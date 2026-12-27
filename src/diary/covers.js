// 卡片的插画随本地配色绘制，不依赖外部图片。
function canvas(parent, viewBox) {
  const svg = parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('preserveAspectRatio', 'xMaxYMax meet');
  svg.setAttribute('aria-hidden', 'true');
  parent.append(svg);
  function add(tag, attrs) {
    const el = parent.ownerDocument.createElementNS(svg.namespaceURI, tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
    svg.append(el);
    return el;
  }
  return {
    path: (d, fill, attrs) => add('path', { d, fill, ...attrs }),
    line: (d, stroke, width = 1.5) => add('path', {
      d, stroke, fill: 'none', 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
    }),
    oval: (cx, cy, rx, ry, fill) => add('ellipse', { cx, cy, rx, ry, fill })
  };
}

function shore(parent) {
  const { path, line, oval } = canvas(parent, '0 0 350 194');
  oval(261, 72, 34, 34, '#ffb168');
  path('M93 136 Q118 132 153 111 T206 101 Q226 108 249 95 T287 82 Q320 60 350 54V145H93Z', '#cda18c');
  path('M85 143Q130 118 170 123 T252 109Q288 94 350 76V149H85Z', '#987f79');
  path('M0 138Q70 146 149 135 T350 122V194H0Z', '#f2c4a2');
  path('M210 130L287 126L272 133L303 137L248 141L277 145L219 148L270 152L241 158L193 171L281 165L237 161L303 151L281 143L307 130Z', '#ffe1ac');
  for (const [x,y,w] of [[159,140,38],[143,145,13],[170,153,56],[261,150,20],[205,159,30],[269,163,52],[138,168,31],[221,179,85]]) {
    line('M' + x + ' ' + y + 'h' + w, '#fff1ca', 1.3);
  }
  path('M350 94 Q323 91 300 111L266 120L296 124L252 127L350 131Z', '#4b5e58');
  for (const [x,y,h] of [[313,114,24],[326,112,34],[338,111,28],[347,113,42],[302,119,15],[291,119,13]]) {
    path('M' + x + ' ' + y + 'l' + (-h/4) + ' 0 ' + h/4 + ' ' + (-h) + ' ' + h/4 + ' ' + h + 'Z', '#455852');
  }
  path('M0 145 Q37 131 81 143 T166 158 Q199 164 231 182L274 194H0Z', '#7c8471');
  path('M0 156 Q68 137 156 169L211 194H0Z', '#455852');
  path('M350 155Q332 155 308 169T215 194H350Z', '#344c49');
  for (const x of [292,304,320,331,343]) {
    const y = 176 - (x % 13);
    line('M'+x+' '+y+'q2 -20 -5 -31m5 31q4 -16 9 -21', '#344c49');
    path('M'+(x-5)+' '+(y-31)+'q-7 -2 -7 -11q7 3 7 11', '#344c49');
  }
  line('M189 49q6 -1 9 4q1 -5 7 -7M214 29q5 0 7 4q2 -4 6 -5M208 65q4 -1 6 3q1 -4 6 -5', '#73564a', 1.7);
}

function companion(parent) {
  const { path, oval, line } = canvas(parent, '0 0 180 176');
  const fur = '#fff6dc', ink = '#49342e', ginger = '#ef9552';
  oval(97, 151, 76, 10, '#e79675');
  const edge = { stroke: ink, 'stroke-width': 3.2, 'stroke-linejoin': 'round' };
  path('M127 141C169 153 173 105 162 94C153 85 145 96 151 106Q160 131 130 124Z', ginger, edge);
  path('M44 121Q39 86 86 79Q141 78 144 126Q148 151 132 151H50Q32 150 44 121Z', fur, edge);
  path('M80 105Q53 106 48 90T47 50L51 25Q52 20 58 24L76 36Q88 32 100 36L119 23Q125 20 126 29L131 59Q143 103 80 105Z', fur, edge);
  path('M54 26L75 39L64 57L49 60Z M101 38L123 26L128 55L115 56Z', ginger);
  line('M61 67q6 6 12 0M100 67q6 6 12 0M80 77q3 5 7 0q4 5 7 0M86 76v-3', ink, 2.9);
  oval(86,73,3,2,ink);
  oval(62,78,7,3,'#f2b3a5'); oval(112,78,7,3,'#f2b3a5');
  line('M27 67l20 5M29 80l18 -2M126 71l19 -5M127 78l18 3', ink, 2.3);
  path('M33 114q30 -3 53 11q20 -15 58 -12l-8 33q-24 -2 -50 8q-18 -9 -47 -9Z','#729989',edge);
  line('M86 125v28M46 120l27 5M102 125l25 -5','#e8e9c8',2.2);
  path('M45 118C26 97 12 122 37 130Q50 134 45 118Z M138 118C152 96 169 118 145 128Q133 133 138 118Z',fur,edge);
  for (const [x,y] of [[24,43],[146,32],[158,54],[24,100]]) {
    path('M'+x+' '+y+'q1 7 7 8q-6 1 -7 8q-1 -7 -7 -8q6 -1 7 -8','#fff3be');
  }
}

module.exports = { shore, companion };
