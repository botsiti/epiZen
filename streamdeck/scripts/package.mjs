import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {unzipSync} from 'fflate';
import {build,folder,output,names,root,plugin,zip} from './build-profiles.mjs';
import {validate} from './validate.mjs';

build();
execFileSync(root+'node_modules/.bin/streamdeck',['pack',output+folder,'--no-update-check','--force','--output',output],{stdio:'inherit'});
const file = plugin+'.streamDeckPlugin';
const payload = readFileSync(output+file);
const contents = unzipSync(payload);
// Refuse stale stage files or incidental local configuration, even if the CLI
// considers them packable. OBS code may read a password, never embed one.
const sourceFiles = readdirSync(root+folder).filter(name=>/^[a-z]+[.]mjs$/.test(name));
const allowed = new Set([...sourceFiles,'manifest.json','assets/icon.svg','assets/plugin.png','assets/plugin@2x.png',
  ...names.map(name=>'profiles/'+name+'.streamDeckProfile')].map(path=>folder+'/'+path));
const entries = Object.keys(contents).filter(path=>!path.endsWith('/'));
assert.deepEqual(new Set(entries),allowed);
const auditText = text => assert.doesNotMatch(text,
  /davinci|resolve[.]png|[/]Users[/]|[/]Volumes[/]|[/]home[/]|DeviceUUID|serialNumber|-----BEGIN [A-Z ]*PRIVATE KEY|(?:password|token|secret|api_key|stream_key)["']?\s*[:=]\s*["'][^"']+["']/i);
for (const entry of entries) {
  if (entry.endsWith('.mjs') || entry.endsWith('.svg') || entry.endsWith('.json'))
    auditText(Buffer.from(contents[entry]).toString());
}
const files = {[file]:payload,'README.md':readFileSync(root+'README.md')};
auditText(files['README.md'].toString());
for (const name of names) {
  const path = 'profiles/'+name+'.streamDeckProfile';
  files[path]=contents[folder+'/'+path];
}
const manifest = JSON.parse(Buffer.from(contents[folder+'/manifest.json']));
assert.deepEqual(manifest.Profiles.map(p=>p.Name),names.map(name=>'profiles/'+name));
assert(manifest.Profiles.every(p=>p.DeviceType===1 && p.DontAutoSwitchWhenInstalled));
console.log('Package allowlist and private data checks passed for',entries.length,'plugin entries and README');
console.log(validate(process.argv[2],name=>files['profiles/'+name+'.streamDeckProfile']));
writeFileSync(output+'epizen-streamdeck-mini-bundle.zip',zip(files));
