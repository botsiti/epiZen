import {icon} from '../dev.epizen.deck.sdPlugin/art.mjs';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,readdirSync,copyFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {zipSync,strToU8} from 'fflate';
import {Resvg} from '@resvg/resvg-js';

export const root = fileURLToPath(new URL('../',import.meta.url));
export const plugin = 'dev.epizen.deck';
export const folder = plugin+'.sdPlugin';
export const output = root+'dist/';
export const pages = JSON.parse(readFileSync(root+'profiles/mini.json'));
export const names = Object.keys(pages);
export const json = data => strToU8(JSON.stringify(data,null,2)+'\n');
export const zip = files => zipSync(files,{level:9,mtime:new Date(2026,0,1)});
export function id(name) {
  const hash = createHash('sha256').update(plugin+'/mini/v1/'+name).digest();
  hash[6]=(hash[6]&15)|128;
  hash[8]=(hash[8]&63)|128;
  return hash.subarray(0,16).toString('hex').replace(/^(........)(....)(....)(....)/,'$1-$2-$3-$4-');
}
export function action(name,key,slot) {
  const settings = ['task','complete'].includes(key) ? {key,slot} : {key};
  const base = {
    ActionID:id(name+'/'+slot),LinkedTitle:true,Name:key,Resources:null,State:0,
    States:[{}],Settings:settings,UUID:plugin+'.key',Plugin:{Name:'Epizen Mini',UUID:plugin,Version:'1.0.0.0'}
  };
  if (name === 'Studio' && key !== 'backStudio') {
    return {...base, UUID:'com.streamcraft.deck.'+key, Settings:{},
      Plugin:{Name:'StreamCraft',UUID:'com.streamcraft.deck',Version:'1.0.0.0'}};
  }
  const native = (uuid,plugin,version,settings) => ({
    ...base,UUID:uuid,Plugin:{Name:key,UUID:plugin,Version:version},Settings:settings,
    States:[{Image:key+'.png',Title:''},{Image:key+'.png',Title:''}]
  });
  if (key === 'output') return native('com.fredemmott.audiooutputswitch.toggle','com.fredemmott.audiooutputswitch','3.2.0.90',
    {direction:'output',matchStrategy:'ID'});
  if (key === 'play' || key === 'mute') {
    const uuid = 'com.elgato.streamdeck.system.multimedia';
    return native(uuid,uuid,'1.0',{actionIdx:key==='play'?1:4});
  }
  return base;
}
export function archive(name) {
  const prefix = id(name).toUpperCase()+'.sdProfile/';
  const page = id(name+'/page'), pinned = id(name+'/pinned');
  const actions = {};
  pages[name].forEach((key,i) => {
    if (key) actions[[i%3,Math.floor(i/3)].join(',')] = action(name,key,i);
  });
  const layout = Actions => json({Controllers:[{Actions,Type:'Keypad'}],Icon:'',Name:''});
  const files = {
    [prefix+'manifest.json']:json({Name:'Epizen · '+name,Version:'3.0',Device:{Model:'20GAI9901'},
      Pages:{Current:page,Default:pinned,Pages:[page]},ReadOnly:false}),
    [prefix+'Profiles/'+page.toUpperCase()+'/manifest.json']:layout(actions),
    [prefix+'Profiles/'+pinned.toUpperCase()+'/manifest.json']:layout(null),
  };
  for (const action of Object.values(actions)) {
    const file = action.States[0].Image;
    if (file) files[prefix+'Profiles/'+page.toUpperCase()+'/Images/'+file] = new Resvg(icon(action.Name)).render().asPng();
  }
  return zip(files);
}
export function build() {
  const source = root+folder+'/', stage = output+folder+'/';
  for (const d of ['assets','profiles']) mkdirSync(stage+d,{recursive:true});
  for (const f of readdirSync(source).filter(f=>f.endsWith('.mjs'))) copyFileSync(source+f,stage+f);
  const logo = readFileSync(source+'assets/icon.svg');
  writeFileSync(stage+'assets/icon.svg',logo);
  for (const scale of [1,2]) {
    const png = new Resvg(logo,{fitTo:{mode:'width',value:256*scale}}).render().asPng();
    writeFileSync(stage+'assets/plugin'+(scale===2?'@2x':'')+'.png',png);
  }
  const manifest = JSON.parse(readFileSync(source+'manifest.json'));
  manifest.Profiles = names.map(name => ({
    Name:'profiles/'+name,DeviceType:1,AutoInstall:true,DontAutoSwitchWhenInstalled:true,Readonly:false
  }));
  writeFileSync(stage+'manifest.json',json(manifest));
  for (const name of names) writeFileSync(stage+'profiles/'+name+'.streamDeckProfile',archive(name));
}
if (import.meta.main) build();
