// Помощник перетаскивания. Chrome не отдаёт файл другой программе, пока его тянут: Проводник забирает его
// после броска, а DAW просит сразу и получает отказ. Поэтому настоящий WAV перетаскивает эта программа.
//
// Запускает её сам Chrome (native messaging). Сообщения: 4 байта длины и JSON.
//   от расширения: { type: "file", name } , затем { type: "data", data: base64 }..., затем { type: "drag" }
//   обратно:       { type: "ready" } и { type: "done", dropped: bool } или { type: "error", text }
// Файл ложится в Загрузки\yxo и остаётся там, если его куда-то бросили: проект DAW ссылается на него.
using System;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class Program
{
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
        Send(new { type = "ready" });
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
                string folder = Path.Combine(Downloads(), "yxo");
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
