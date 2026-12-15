const shapes = {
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
    '<text x="72" y="120" text-anchor="middle" font-family="Helvetica Neue,Arial,sans-serif" font-weight="700" fill="#f3f6fa" font-size="'+Math.min(26,Math.floor(193/label.length))+'">'+label+'</text></svg>';
}
