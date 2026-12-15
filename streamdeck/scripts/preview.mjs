import {Resvg} from '@resvg/resvg-js';
import {readFileSync,writeFileSync} from 'node:fs';
import {output,pages,names,action} from './build-profiles.mjs';
import {keyImage} from '../dev.epizen.deck.sdPlugin/keys.mjs';

const sample = {
  page:0,pages:2,complete:true,control:true,
  clock:{phase:'pomodoro',seconds:1122},
  rows:[['Ship beta','#78ade8'],['Read memo','#e7ba77'],['Review PR','#c4a4ec'],
    ['Write intro','#e68597'],['Walk','#77cdae']].map(([label,color],i)=>({label,color,active:i===0}))
};
const clips = {replay:true,enabled:true,length:60,record:true,seconds:173};
const width = 1160, height = 1830;
let art = '<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" font-family="Helvetica Neue,Arial,sans-serif">'+
  '<rect width="100%" height="100%" fill="#0b1015"/>'+
  '<text x="54" y="72" fill="#f4f5f5" font-weight="700" font-size="42">Epizen</text>'+
  '<text x="220" y="71" fill="#9fbbb9" font-size="30">Stream Deck Mini</text>'+
  '<text x="1106" y="67" text-anchor="end" fill="#93e3be" font-size="19">8 pages   /   6 keys</text>';
for (const [index,name] of names.entries()) {
  const x=54+546*(index%2), y=134+414*Math.floor(index/2);
  art+='<g transform="translate('+x+' '+y+')"><text fill="#86cbaa" font-size="19">0'+(index+1)+'</text>'+
    '<text x="42" fill="#ebf1f5" font-size="26" font-weight="600">'+name+'</text>'+
    '<rect y="20" width="504" height="350" rx="25" fill="#202b35" stroke="#344350"/>';
  for (const [i,key] of pages[name].entries()) {
    const xx=20+(i%3)*160, yy=43+160*Math.floor(i/3);
    const uid='r'+index+'_'+i;
    art+='<clipPath id="'+uid+'"><rect x="'+xx+'" y="'+yy+'" width="144" height="144" rx="16"/></clipPath>';
    if (!key) {
      art+='<rect x="'+xx+'" y="'+yy+'" width="144" height="144" rx="16" fill="#0c1218"/>';
      continue;
    }
    const a=action(name,key,i);
    const svg=a.Plugin.UUID==='com.streamcraft.deck'
      ?readFileSync(process.argv[2]+'/'+key+'.svg','utf8')
      :keyImage({key,slot:i},sample,clips);
    const png = new Resvg(svg,{fitTo:{mode:'width',value:288}}).render().asPng();
    art+='<image clip-path="url(#'+uid+')" x="'+xx+'" y="'+yy+'" width="144" height="144" href="data:image/png;base64,'+png.toString('base64')+'"/>';
  }
  art+='</g>';
}
art+='<text x="54" y="1800" fill="#98acae" font-size="18">Sample tasks and timer    /    Studio uses installed StreamCraft artwork    /    System has one free key</text></svg>';
writeFileSync(output+'mini-pages-preview.png',new Resvg(art,{fitTo:{mode:'zoom',value:1.5}}).render().asPng());
