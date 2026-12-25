// Original drawings: one key, ladder and chair, each built on four visual ideas.
// Same colours and drawing style throughout, so the idea is the only thing that changes.
const K='#1c1420',R='#d8260f',T='#f7b5c4',W='#fff6f2',M='#8d5f74';
const r=(x,y,w,h,f=K,rx=0,t='')=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${f}"${t?` transform="${t}"`:''}/>`;
const p=(d,f=K,x='')=>`<path d="${d}" fill="${f}" ${x}/>`;
const s=(d,w=8,c=K)=>`<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const c=(x,y,q,f=K)=>`<circle cx="${x}" cy="${y}" r="${q}" fill="${f}"/>`;
const bit=(t,x,y,q,f)=>({
  button:c(x,y,q,f)+[[-1,-1],[1,-1],[-1,1],[1,1]].map(([a,b])=>c(x+a*q*.3,y+b*q*.3,q*.16,T)).join(''),
  washer:c(x,y,q,f)+c(x,y,q*.45,T),
  nut:`<polygon points="${[0,1,2,3,4,5].map(i=>[x+q*Math.cos(i*Math.PI/3),y+q*Math.sin(i*Math.PI/3)].map(n=>n.toFixed(1)).join()).join(' ')}" fill="${f}"/>`+c(x,y,q*.42,T),
  screw:c(x,y,q,f)+r(x-q*.7,y-q*.14,q*1.4,q*.28,T,0,`rotate(35 ${x} ${y})`)
}[t]);
const key=(x,f=K)=>s(`M${x} 41a13 13 0 1 0 .1 0Z`,8,f)+r(x-4.5,66,9,84,f)+r(x+2,122,15,8,f)+r(x+2,138,12,8,f);
const rails=r(58,16,10,170)+r(132,16,10,170);
export const ART={
 ladder:{
  break:rails+[38,68,128,158].map(y=>r(62,y,76,9)).join('')+r(42,96,116,14,R,2,'rotate(-8 100 103)')+[[56,109],[144,97]].map(([x,y])=>c(x,y,2.6,W)).join(''),
  merge:p('M80 46 8 22V74L80 58Z',W)+p('M120 46 192 22V74L120 58Z',W)+s('M86 70 60 186M114 70 140 186',10)+[92,117,142,166].map((y,i)=>r(82-i*6,y,36+i*12,8)).join('')+r(84,40,32,26,R)+p('M78 40Q100 12 122 40Z')+r(74,64,52,9,K,2),
  flip:`<path fill="${K}" fill-rule="evenodd" d="M58 12h84v178H58Z${[22,64,106,148].map(y=>`M72 ${y+14}L100 ${y}L128 ${y+14}V${y+31}H72Z`).join('')}"/>`,
  gather:s('M60 62V186',9)+p('M60 8Q76 14 73 48 71 66 60 68 49 66 47 48 44 14 60 8Z',R)+s('M140 14V160',9,M)+p('M131 160h18l9 30h-36Z')+[128,136,144,152].map(x=>s(`M${x} 178v9`,2,T)).join('')
   +r(46,46,88,11,R)+p('M134 46 154 51.5 134 57Z',W)+p('M147 49.6 154 51.5 147 53.4Z')+r(42,74,116,14,W)+[52,62,72,82,92,102,112,122,132,142].map((x,i)=>r(x,74,2.4,i%2?9:6)).join('')+r(44,108,68,9,M,4)+r(110,105,16,15)+p('M126 105h26l6 7.5-6 7.5h-26Z',R)+r(46,138,108,11)+[54,146].map(x=>c(x,143.5,2.6,W)).join('')
 },
 key:{
  break:r(10,24,180,8)+[34,78,166].map(x=>s(`M${x} 30v10`,4)+key(x)).join('')+s('M122 30v24',4)+`<g transform="rotate(180 122 104)">${key(122,R)}</g>`,
  merge:s('M100 18a21 21 0 1 0 .1 0Z',11)+r(94,58,12,118)+r(104,82,28,11)+r(104,102,20,11)+s('M46 134Q52 176 100 178 148 176 154 134',12,R)+p('M28 146 44 112 64 142Z',R)+p('M172 146 156 112 136 142Z',R),
  flip:`<path fill="${K}" fill-rule="evenodd" d="M100 8a54 54 0 1 0 .1 0ZM66 62 100 30 134 62V92H108V72H92V92H66Z"/>`+r(91,112,18,78)+r(105,140,30,14)+r(105,166,22,14),
  gather:[0,1,2,3,4,5,6,7].map(i=>{const a=i*Math.PI/4+Math.PI/8;return bit(['button','nut','washer','screw'][i%4],100+36*Math.cos(a),54+36*Math.sin(a),13,[K,R,M,K][i%4])}).join('')+bit('washer',100,107,11,R)+bit('button',100,130,12,K)+bit('nut',100,154,12,M)+bit('screw',100,178,11,K)+bit('nut',125,154,11,R)+bit('washer',122,178,10,K)
 },
 chair:{
  break:r(56,16,10,92)+r(134,16,10,92)+[26,50,74].map(y=>r(60,y,80,11)).join('')+p('M50 102h100l10 16H40Z')+r(42,118,11,70)+r(66,118,9,52)+r(122,118,9,52)+[[10,8],[7,8],[13,18],[7,10],[10,14],[6,14]].reduce(([o,y],[a,h])=>[o+`<ellipse cx="152" cy="${y+h/2}" rx="${a}" ry="${h/2+1.5}" fill="${R}"/>`,y+h],['',118])[0],
  merge:s('M64 100 48 18',11)+s('M58 34 82 32M61 54 84 52M65 74 87 72',7)+s('M82 24 92 98',7)+r(56,96,86,12,K,3)+s('M66 108 62 142M130 108 138 142',10)+p('M18 138H182Q166 184 100 184 34 184 18 138Z')+s('M8 172q15-12 31 0t31 0 31 0 31 0 31 0 29-3',8,R),
  flip:`<path fill="${K}" fill-rule="evenodd" d="M50 10h100v100H50Z${[77,123].map(x=>`M${x} 22a10 10 0 1 0 .1 0ZM${x-15} 100V64q0-17 15-17t15 17V100Z`).join('')}"/>`+r(40,108,120,15,K,3)+r(48,120,12,68)+r(140,120,12,68)+r(56,150,88,8),
  gather:r(54,12,16,36,R)+r(55,50,14,26,K,0,'rotate(3 62 63)')+r(53,78,17,24,M)+r(131,12,15,24)+r(130,38,17,36,M,0,'rotate(-3 138 56)')+r(131,76,15,26,R)+p('M73 18h54l-4 14H73Z')+r(73,42,54,11,W)+r(73,64,26,12,R)+r(101,64,26,12)
   +p('M42 106h40v17H46Z')+r(84,106,32,17,R)+p('M118 106h40l-4 17h-36Z',M)+r(50,126,14,28,W)+r(49,156,15,32,K,0,'rotate(-3 57 172)')+p('M134 126h18l-3 34h-12Z')+r(135,162,14,26,R)+r(68,140,62,9,M)
 }
};
