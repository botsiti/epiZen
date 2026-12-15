const shapes = {
  recordings:['Recordings','M3 7h10l3 4h13v16H3ZM3 15h26','#ecbc7c'],
  obs:['Open OBS','M30 16a14 14 0 1 1-28 0 14 14 0 0 1 28 0ZM9 7a8 8 0 0 0 14 7m-1-5a8 8 0 0 0-2 16M11 25a8 8 0 0 0-4-13','#a4bcf8'],
  studio:['Studio','M3 8h17v16H3ZM20 13l9-5v16l-9-5Z','#fa947f'],
  apps:['Apps','M4 4h9v9H4ZM19 4h9v9h-9ZM4 19h9v9H4ZM19 19h9v9h-9Z','#b8a3ff'],
  system:['System','M4 7h8m5 0h11M4 16h15m5 0h4M4 25h4m5 0h15M12 4v6m7 3v6M8 22v6','#95c6ff'],
  talk:['Talking Head','M12 7a4 4 0 0 1 8 0v9a4 4 0 0 1-8 0ZM6 14v2a10 10 0 0 0 20 0v-2M16 26v4','#f5ad72'],
  suit:['Mr. Suit','M4 7h24v21H4ZM11 7V3h10v4M4 15l12 4 12-4M16 17v4','#d4b8ff'],
  orca:['Orca','M6 4h20a3 3 0 0 1 3 3v18a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM8 11l5 5-5 5m9 0h6','#80cafa'],
  epizen:['Epizen','M28 16H4a12 12 0 1 1 4 9'],
  obsidian:['Obsidian','M5 22 9 9 20 2l7 14-8 14-9-3ZM9 9l10 21m1-28-5 17 12-3','#b99bfd'],
  settings:['Settings','M4 7h8m5 0h11M4 16h15m5 0h4M4 25h4m5 0h15M12 4v6m7 3v6M8 22v6'],
  play:['Play / Pause','M4 5v22l14-11Zm18 1v20m6-20v20','#93c9ff'],
  output:['Output','M4 20v-5a12 12 0 0 1 24 0v5M4 17h6v10H4Zm18 0h6v10h-6Z','#f1b979'],
  mute:['Mute','M3 12h6l8-7v22l-8-7H3Zm20 1 6 6m-6 0 6-6','#ff998e'],
  home:['Home','M3 12 16 2l13 10v16H20V18h-8v10H3Z'],
  tasks:['Tasks','M2 7l3 3 5-6M14 7h15M2 17l3 3 5-6M14 17h15M14 27h15'],
  today:['Today','M4 6h24v22H4ZM4 12h24M10 3v6m12-6v6M11 20l3 3 7-7'],
  stop:['Stop','M7 7h18v18H7Z','#ff987e'],
  break:['Break','M3 12h21v7q0 9-10 9T3 19ZM24 13h3a4 4 0 0 1 0 8h-3M9 7V3m7 4V3','#edc57e'],
  skip:['Skip','M5 5v22l17-11Zm21 0v22','#9bc6ff'],
  reset:['Reset','M4 6v8h8M4 14a12 12 0 1 1 3 10','#c6abff'],
};
export function icon(key, override) {
  if (!Object.hasOwn(shapes,key)) return;
  const [name,d,accent='#93e3be'] = shapes[key];
  const label = override || name;
  return '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">'+
    '<rect width="144" height="144" fill="#131c24"/><path transform="translate(40 21) scale(2)" stroke-linejoin="round" stroke-linecap="round" fill="none" stroke="'+accent+'" stroke-width="2.35" d="'+d+'"/>'+
    '<text x="72" y="120" text-anchor="middle" font-family="Helvetica Neue,Arial,sans-serif" font-weight="700" fill="#f3f6fa" font-size="'+Math.min(26,Math.floor(119/[...label].reduce((width,c)=>width+(/[MW]/.test(c)?.92:/[il .]/.test(c)?.32:.62),0)))+'">'+label+'</text></svg>';
}
