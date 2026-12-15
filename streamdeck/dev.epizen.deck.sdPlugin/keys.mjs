const xml = text => String(text).replace(/\p{Cc}/gu,' ').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export const time = seconds => [Math.floor(seconds/60), seconds%60].map(x => String(x).padStart(2,'0')).join(':');
export function tile(title, caption='', accent='#94e6c1', art='') {
  const size = Math.min(38, Math.floor(206/Math.max(1,[...title].length)));
  return '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">'+
    '<rect width="144" height="144" fill="#131c24"/><g text-anchor="middle" font-family="Helvetica Neue,Arial,sans-serif" font-weight="700">'+
    art+'<text x="72" y="'+(art?116:73)+'" fill="#f4f6fa" font-size="'+size+'">'+xml(title)+'</text>'+
    '<text x="72" y="106" fill="'+accent+'" font-size="18">'+xml(caption)+'</text></g></svg>';
}
export function keyImage({key,slot}, view) {
  if (key === 'today') return tile('Today','Hold · week');
  if (key === 'task' && view) return taskTile(view.rows?.[slot],slot===0 && view.message);
  if (key === 'backTasks') return tile('Home', (1+(view?.page??0))+' / '+(view?.pages??1));
  const clock = view?.clock;
  if (!clock) return tile(view?'Disabled':'Offline','Epizen');
  const {phase,seconds,issue} = clock;
  if (key === 'clock' || key === 'focus') return tile(time(seconds),issue || phase,issue?'#ff9078':'#94e6c1');
  return tile(({stop:'Stop',break:'Break',skip:phase==='rest'?'End rest':'Skip',reset:'Reset'})[key] || 'Epizen',
    ({stop:'Save time',break:'Start',skip:'Break',reset:'Hold 2s'})[key] || 'Connected');
}

export function taskTile(row, message) {
  if (!row) return message ? tile(message,'Today') : tile('');
  const color = /^#[0-9a-f]{6}$/i.test(row.color) ? row.color : '#94e6c1';
  const brightness = [1,3,5].reduce((v,i,k)=>v+parseInt(color.slice(i,i+2),16)*[.299,.587,.114][k],0);
  const words = row.label.trim().split(/\s+/u).flatMap(w=>w.match(/.{1,8}/gu)||[]);
  const lines = [];
  for (const word of words) {
    if (lines.length && [...lines.at(-1)+' '+word].length<=8) lines[lines.length-1]+=' '+word;
    else lines.push(word);
  }
  if (lines.length>3) lines[2]=[...lines[2]].slice(0,6).join('')+'…';
  const visible = lines.slice(0,3);
  return '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144"><rect width="144" height="144" fill="'+color+'"/>'+
    (row.active?'<rect x="5" y="5" width="134" height="134" rx="17" fill="none" stroke="white" stroke-width="7"/>':'')+
    '<g font-family="Helvetica Neue,Arial,sans-serif" font-weight="700" text-anchor="middle" fill="'+(brightness>140?'#101923':'#fff')+'">'+
    visible.map((s,i)=>'<text x="72" y="'+(81+(i-(visible.length-1)/2)*32)+'" font-size="'+Math.min(30,Math.floor(146/[...s].length))+'">'+xml(s)+'</text>').join('')+'</g></svg>';
}
