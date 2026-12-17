// Помощник YXO: перетаскивает файл в DAW, обновляет расширение и пишет журнал.
//
// Chrome не отдаёт файл другой программе, пока его тянут: Проводник забирает его
// после броска, а DAW просит сразу и получает отказ. Поэтому настоящий WAV перетаскивает эта программа.
//
// Запускает её сам Chrome (native messaging). Сообщения: 4 байта длины и JSON.
//   от расширения: { type: "file", name } , затем { type: "data", data: base64 }..., затем { type: "drag" }
//   или            { type: "update", version, current }, ответ { type: "updated" } или error
//   или            { type: "log", text }: строки в yxo.log
//   обратно:       { type: "ready", canUpdate, log } и { type: "done", dropped: bool } или { type: "error", text }
// Файл ложится в Загрузки\YXO и остаётся там, если его куда-то бросили: проект DAW ссылается на него.
using System;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class Program
{
    const string Releases = "https://github.com/dimalebedeff/yxo/releases/download/";
    static readonly string Home = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string FolderFile = Path.Combine(Home, "folder.txt"); // где лежит YXO, пишет install.ps1
    const int LogMax = 1024 * 1024; // больше мегабайта журнал не растёт
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    static readonly Stream Output = Console.OpenStandardOutput();
    static Control window;
    static FileStream file;
    static string path;

    [STAThread]
    static void Main()
    {
        window = new Control();
        window.CreateControl();
        IntPtr handle = window.Handle; // создаёт окно, без него некуда передавать вызовы
        new Thread(Read) { IsBackground = true }.Start();
        try { TrimLog(); } catch (Exception) { } // до ready: после него уже приходят новые строки
        Send(new { type = "ready", canUpdate = CanUpdate(), log = true });
        Application.Run();
    }

    static void Read()
    {
        Stream input = Console.OpenStandardInput();
        try
        {
            while (true)
            {
                int length = BitConverter.ToInt32(Take(input, 4), 0);
                var message = Json.Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(Take(input, length)));
                try { Handle(message); }
                catch (Exception error)
                {
                    Discard();
                    Send(new { type = "error", text = error.Message });
                }
            }
        }
        catch (EndOfStreamException) { } // панель закрыли
        Discard();
        Environment.Exit(0);
    }

    static byte[] Take(Stream input, int count)
    {
        var buffer = new byte[count];
        for (int at = 0; at < count;)
        {
            int got = input.Read(buffer, at, count - at);
            if (got == 0) throw new EndOfStreamException();
            at += got;
        }
        return buffer;
    }

    static void Send(object message)
    {
        byte[] body = Encoding.UTF8.GetBytes(Json.Serialize(message));
        lock (Output)
        {
            Output.Write(BitConverter.GetBytes(body.Length), 0, 4);
            Output.Write(body, 0, body.Length);
            Output.Flush();
        }
    }

    static void Handle(Dictionary<string, object> message)
    {
        switch ((string)message["type"])
        {
            case "file":
                Discard();
                string folder = Path.Combine(Downloads(), "YXO");
                Directory.CreateDirectory(folder);
                path = Free(folder, Path.GetFileName((string)message["name"]));
                file = new FileStream(path, FileMode.CreateNew);
                break;
            case "data":
                if (file == null) break;
                byte[] part = Convert.FromBase64String((string)message["data"]);
                file.Write(part, 0, part.Length);
                break;
            case "drag":
                if (file == null) break;
                file.Dispose();
                file = null;
                window.Invoke((MethodInvoker)Drag);
                break;
            case "log":
                try { File.AppendAllText(LogFile(), (string)message["text"] + "\r\n"); }
                catch (Exception) { } // без журнала всё остальное должно работать
                break;
            case "update":
                Update((string)message["version"], (string)message["current"]);
                Send(new { type = "updated" });
                break;
        }
    }

    static string LogFile()
    {
        string folder = File.Exists(FolderFile) ? File.ReadAllText(FolderFile).Trim() : "";
        return Path.Combine(Directory.Exists(folder) ? folder : Home, "yxo.log"); // папку могли перенести
    }

    /// Из выросшего журнала остаётся последняя половина.
    static void TrimLog()
    {
        string log = LogFile();
        if (!File.Exists(log) || new FileInfo(log).Length <= LogMax) return;
        string text = File.ReadAllText(log);
        File.WriteAllText(log, text.Substring(text.IndexOf('\n', text.Length / 2) + 1));
    }

    /// Сам обновляется только выпуск с GitHub: в нём есть ключ. Исходники обновляют через git.
    static bool CanUpdate()
    {
        try
        {
            string manifest = Path.Combine(File.ReadAllText(FolderFile).Trim(), "extension", "manifest.json");
            return Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(manifest)).ContainsKey("key");
        }
        catch (Exception) { return false; }
    }

    /// Ставит версию из релиза GitHub поверх установленной. Адрес зашит здесь, расширение передаёт только номер.
    static void Update(string version, string current)
    {
        if (!CanUpdate()) throw new Exception("Не нашёл папку YXO. Запусти в ней install.cmd и попробуй снова");
        if (!Regex.IsMatch(version, @"^\d+(\.\d+){1,3}$")) throw new Exception("Неверный номер версии");
        string folder = File.ReadAllText(FolderFile).Trim();
        string manifest = Path.Combine(folder, "extension", "manifest.json");
        // Файлы уже заменены, а перезапустить расширение не успели: закрыли панель
        if (File.Exists(manifest) && VersionIn(manifest) == version) return;
        // Папку могли перенести или распаковать новую рядом. Чужое не трогаем
        if (!File.Exists(manifest) || VersionIn(manifest) != current)
            throw new Exception("Не нашёл папку YXO. Запусти в ней install.cmd и попробуй снова");

        string temp = Path.Combine(Home, "update");
        if (Directory.Exists(temp)) Directory.Delete(temp, true);
        Directory.CreateDirectory(temp);
        try
        {
            string zip = Path.Combine(temp, "yxo.zip");
            ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072; // TLS 1.2
            try { using (var web = new WebClient()) web.DownloadFile(Releases + "v" + version + "/yxo-" + version + ".zip", zip); }
            catch (WebException) { throw new Exception("Не скачалось. Проверь интернет и попробуй снова"); }
            ZipFile.ExtractToDirectory(zip, temp);
            string fresh = Path.Combine(temp, "yxo");
            string freshManifest = Path.Combine(fresh, "extension", "manifest.json");
            if (VersionIn(freshManifest) != version) throw new Exception("В архиве другая версия");

            foreach (string from in Directory.GetFiles(fresh, "*", SearchOption.AllDirectories))
            {
                if (from == freshManifest) continue;
                string to = Path.Combine(folder, from.Substring(fresh.Length + 1));
                Directory.CreateDirectory(Path.GetDirectoryName(to));
                File.Copy(from, to, true);
            }
            Install(Path.Combine(folder, "helper", "install.ps1"));
            // Номер версии меняется последним: если что-то сорвётся раньше, обновление можно повторить
            File.Copy(freshManifest, manifest, true);
        }
        finally { Directory.Delete(temp, true); }
    }

    static string VersionIn(string manifest)
    {
        return (string)Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(manifest))["version"];
    }

    /// Пересобирает помощник. Вывод забираем себе, иначе он попадёт в канал, по которому идут сообщения Chrome.
    static void Install(string script)
    {
        var info = new ProcessStartInfo("powershell.exe", "-NoProfile -ExecutionPolicy Bypass -File \"" + script + "\"")
        {
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
        };
        using (var process = Process.Start(info))
        {
            process.StandardInput.Close();
            process.ErrorDataReceived += delegate { };
            process.BeginErrorReadLine();
            process.StandardOutput.ReadToEnd();
            process.WaitForExit();
            if (process.ExitCode != 0) throw new Exception("Помощник не собрался. Запусти install.cmd в папке YXO");
        }
    }

    static void Drag()
    {
        bool dropped = false;
        uint mine = GetCurrentThreadId();
        uint process;
        // Активное окно, а не окно под курсором: при резком движении курсор уже ушёл из Chrome
        uint browser = GetWindowThreadProcessId(GetForegroundWindow(), out process);
        bool attached = browser != 0 && browser != mine && AttachThreadInput(mine, browser, true);
        try
        {
            if (Pressed())
            {
                var data = new DataObject();
                data.SetFileDropList(new StringCollection { path });
                dropped = window.DoDragDrop(data, DragDropEffects.Copy | DragDropEffects.Link) != DragDropEffects.None;
            }
        }
        finally
        {
            if (attached) AttachThreadInput(mine, browser, false);
        }
        if (dropped) path = null;
        else Discard();
        Send(new { type = "done", dropped = dropped });
    }

    static bool Pressed()
    {
        return GetAsyncKeyState(GetSystemMetrics(23) != 0 ? 2 : 1) < 0; // 23: кнопки мыши поменяны местами
    }

    /// Файл, который никуда не бросили, не нужен.
    static void Discard()
    {
        if (file != null) file.Dispose();
        file = null;
        if (path != null) File.Delete(path);
        path = null;
    }

    static string Free(string folder, string name)
    {
        string result = Path.Combine(folder, name);
        for (int i = 1; File.Exists(result); i++)
            result = Path.Combine(folder, Path.GetFileNameWithoutExtension(name) + " (" + i + ")" + Path.GetExtension(name));
        return result;
    }

    static string Downloads()
    {
        IntPtr pointer;
        Marshal.ThrowExceptionForHR(SHGetKnownFolderPath(new Guid("374DE290-123F-4565-9164-39C4925E467B"), 0, IntPtr.Zero, out pointer));
        try { return Marshal.PtrToStringUni(pointer); }
        finally { Marshal.FreeCoTaskMem(pointer); }
    }

    [DllImport("shell32.dll")] static extern int SHGetKnownFolderPath([MarshalAs(UnmanagedType.LPStruct)] Guid id, uint flags, IntPtr token, out IntPtr path);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool attach);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
}
