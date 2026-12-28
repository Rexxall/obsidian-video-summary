import json,base64,io,sys
from PIL import Image
D=5.0;T=15.0;UP=24;H=600-UP  # the reader's toolbar row is cropped away
def b64(im,q):
    o=io.BytesIO();im.convert('RGB').save(o,'WEBP',quality=q,method=6);return 'data:image/webp;base64,'+base64.b64encode(o.getvalue()).decode()
def kf(name,pts,prop):
    return f'@keyframes {name}{{'+''.join(f'{t/T*100:.2f}%{{{prop(v)}}}' for t,v in pts)+'}'
for l,suf in(('en',''),('zh','-zh'),('ja','-ja')):
  for k,mode in(('l','light'),('d','dark')):
    b=json.load(open(f'rec-{l}/boxes-{k}.json'));n=Image.open(f'rec-{l}/note-{k}.png').convert('RGB')
    h2=b[0]['h2'];L=[]
    for i in range(3):
        end=h2[i+1] if i<2 else 1e9
        L.append(next(x for x in b[0]['links'] if x[0]==b[i+1]['hit'] and h2[i]<x[2]<end))
    off=[round(max(h2[i]-24,L[i][2]-460)) for i in range(3)]
    y0=off[0];y1=min(off[2]+600,n.height//2);off=[min(o,y1-600) for o in off]
    nc=n.crop((0,y0*2,n.width,y1*2));nc.paste(n.getpixel((6,y0*2+60)),(0,0,nc.width,30))
    note=b64(nc,86)
    v=b[1]['vid'];vx,vy,vw,vh=v['x'],v['y']-UP,v['w'],v['h']
    sides=[b64(Image.open(f'rec-{l}/side-{k}{i}.png'),86) for i in range(3)]
    vids=[[b64(Image.open(f'rec-en/vid-l{i}{j}.png'),84) for j in (0,2,3,5)] for i in range(3)]
    bg='#%02x%02x%02x'%n.getpixel((6,y0*2+60));line='#00000018' if k=='l' else '#ffffff1f'
    c=[(L[i][1]+L[i][3]*.55,L[i][2]-off[i]+L[i][4]*.6) for i in range(3)]
    css=[kf('nt',[(0,off[2]),(.15,off[2]),(1.1,off[0]),(5.0,off[0]),(5.15,off[0]),(6.1,off[1]),(10.15,off[1]),(11.1,off[2]),(15,off[2])],lambda o:f'transform:translateY({y0-o}px)')]
    cp=[]
    for i in range(3):
        s=i*D;p=c[i-1];cp+= [(s,p),(s+.7,p),(s+1.45,c[i])]
    cp.append((15,c[2]));css.append(kf('cu',cp,lambda p:f'transform:translate({p[0]:.1f}px,{p[1]:.1f}px)'))
    body=[]
    for i in range(3):
        s=i*D+1.75;e=s+D
        def on(a,z,f):
            if z<=T:return [(0,0),(a,0),(a+f,1),(z,1),(min(z+f,T),0),(T,0)] 
            z-=T;return [(0,1),(z,1),(z+f,0),(a,0),(a+f,1),(T,1)]
        css.append(kf(f's{i}',on(s,e,.12),lambda o:f'opacity:{o}'))
        css.append(kf(f'r{i}',[(0,0),(i*D+1.55,0),(i*D+1.6,1),(i*D+2.1,0),(T,0)],lambda o:f'opacity:{o*.55}'))
        css.append(kf(f'q{i}',[(0,.3),(i*D+1.6,.3),(i*D+2.1,1),(T,1)],lambda o:f'transform:scale({o})'))
        fr=''
        for j in range(4):
            if j:
                a=s+j*1.0
                css.append(kf(f'v{i}{j}',on(a,e+.05,.9) if a+.9<T or e>T else on(a,e,.1),lambda o:f'opacity:{o}'))
            fr+=f'<image class="{"v" if j else ""}" style="{f"animation-name:v{i}{j}" if j else ""}" href="{vids[i][j]}" x="{vx}" y="{vy}" width="{vw}" height="{vh}" preserveAspectRatio="none"/>'
        body.append(f'<g class="s{" on" if i==0 else ""}" style="animation-name:s{i}"><image href="{sides[i]}" x="520" y="{-UP}" width="380" height="600"/><rect x="521" y="0" width="379" height="{vy-1}" fill="{bg}"/><rect x="{vx-1}" y="{vy-1}" width="{vw+2}" height="{vh+2}" fill="{bg}"/><g clip-path="url(#v)"><rect x="{vx}" y="{vy}" width="{vw}" height="{vh}"/>{fr}</g></g>')
    rip=''.join(f'<g transform="translate({c[i][0]:.1f},{c[i][1]:.1f})"><circle class="r" style="animation-name:r{i},q{i}" r="24" fill="{"#b03026" if k=="l" else "#e2543a"}"/></g>' for i in range(3))
    svg=f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 {H}" width="900" height="{H}"><style>image{{image-rendering:auto}}.n{{animation:nt {T}s infinite cubic-bezier(.4,0,.2,1)}}.c{{animation:cu {T}s infinite cubic-bezier(.4,0,.2,1)}}.s,.v,.r{{opacity:0;animation-duration:{T}s;animation-iteration-count:infinite;animation-timing-function:linear}}{"".join(css)}@media (prefers-reduced-motion:reduce){{*{{animation:none!important}}.on{{opacity:1}}.c{{transform:translate({c[0][0]:.1f}px,{c[0][1]:.1f}px)}}}}</style><defs><clipPath id="a"><rect width="900" height="{H}" rx="14"/></clipPath><clipPath id="p"><rect width="520" height="{H}"/></clipPath><clipPath id="v"><rect x="{vx+.75}" y="{vy+.75}" width="{vw-1.5}" height="{vh-1.5}" rx="14"/></clipPath></defs><g clip-path="url(#a)"><rect width="900" height="{H}" fill="{bg}"/><g clip-path="url(#p)"><g class="n"><image href="{note}" x="0" y="0" width="520" height="{y1-y0}"/></g></g>{"".join(body)}<path d="M520 0V{H}" stroke="{line}"/>{rip}<g class="c"><path d="M0 0V21L5.2 16.2L8.8 24.4L12.6 22.8L9 14.8H16Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></g></g><rect x=".5" y=".5" width="899" height="{H-1}" rx="13.5" fill="none" stroke="#80808066"/></svg>'''
    open(f'demo{suf}-{mode}.svg','w').write(svg);print(l,mode,len(svg)//1024,'KB',off,[x[0] for x in L])
