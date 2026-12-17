// Собирает папку dist/YXO и архив dist/yxo-<версия>.zip, которые ставятся из любого места.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// С ключом номер расширения постоянный и не зависит от папки. В исходники ключ не кладём:
// номер сменился бы, и записи уже установленной копии стали бы недоступны.
const KEY = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAh0n9TZ9dZIXaXu0UI5fAqHedv06uHIG65PE8G4ki/rRRNI5bEqGBLj9AeGeuLoazckTpKswdfEQV8X2e7hoTK57yEYI8KIeo2ZUjL25bZ5NlClVABE+VAnuxN0/J9XosE88ft/XPOtF5VOhCYXcKYfOocSaBNXsJaSQ2Ic3m9Vq+aXUAn8PFHZhisjx6f2nbt6Qd9JuhR/LTulFGCccGV4rNhTumeE6/DncRO2sy0ku7b/rcp2eJ1T11LtBhe5WH4NwclveCcfBsrN76UlOPYaUQscSJgT96DlWGzjnS92+Ee8KEdarLuFgNOYcAPKgoothNCaL42BbwiK9E7oR6FQIDAQAB';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const out = join(dist, 'YXO');
rmSync(dist, { recursive: true, force: true });
for (const folder of ['helper', 'design']) mkdirSync(join(out, folder), { recursive: true });

cpSync(join(root, 'extension'), join(out, 'extension'), { recursive: true });
for (const file of ['helper/install.ps1', 'helper/yxo-drag.cs', 'install.cmd', 'uninstall.cmd', 'README.md', 'LICENSE', 'design/rec.png', 'design/edit.png']) {
  cpSync(join(root, file), join(out, file));
}
const path = join(out, 'extension', 'manifest.json');
const manifest = JSON.parse(readFileSync(path, 'utf8'));
writeFileSync(path, `${JSON.stringify({ ...manifest, key: KEY }, null, 2)}\n`);

// Имя архива строчными: по нему его скачивают кнопкой «Обновить» уже установленные версии
const zip = `yxo-${manifest.version}.zip`;
// tar из Windows умеет zip и кладёт в архив папку YXO целиком
execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-c', '-f', zip, 'YXO'], { cwd: dist });
console.log(join(dist, zip));
