const xml = text => String(text).replace(/\p{Cc}/gu,' ').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export const time = seconds => [Math.floor(seconds/60), seconds%60].map(x => String(x).padStart(2,'0')).join(':');
export function tile(title, caption='', accent='#94e6c1', art='') {
  const size = Math.min(38, Math.floor(206/Math.max(1,[...title].length)));
  return '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">'+
    '<rect width="144" height="144" fill="#131c24"/><g text-anchor="middle" font-family="Helvetica Neue,Arial,sans-serif" font-weight="700">'+
    art+'<text x="72" y="'+(art?116:73)+'" fill="#f4f6fa" font-size="'+size+'">'+xml(title)+'</text>'+
    '<text x="72" y="106" fill="'+accent+'" font-size="18">'+xml(caption)+'</text></g></svg>';
}
export function keyImage({key}, view) {
  const clock = view?.clock;
  if (!clock) return tile(view?'Disabled':'Offline','Epizen');
  const {phase,seconds,issue} = clock;
  if (key === 'clock' || key === 'focus') return tile(time(seconds),issue || phase,issue?'#ff9078':'#94e6c1');
  return tile(({stop:'Stop',break:'Break',skip:phase==='rest'?'End rest':'Skip',reset:'Reset'})[key] || 'Epizen',
    ({stop:'Save time',break:'Start',skip:'Break',reset:'Hold 2s'})[key] || 'Connected');
}
