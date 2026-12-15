import numpy as np, cv2, os, sys
W,H=704,484
yy,xx=np.mgrid[0:H,0:W].astype(np.float32)
def hexc(h): h=h.lstrip('#'); return np.array([int(h[i:i+2],16) for i in (4,2,0)],np.float32)/255  # BGR
def glow(img,cx,cy,r,col,a=1.0):
    d=((xx-cx)**2+(yy-cy)**2)/(r*r); m=np.exp(-d*2.2)[...,None]*a
    return img+m*hexc(col)
def screen(a,b): return 1-(1-a)*(1-b)
def bokeh(img,rng,n,col,rmin,rmax,amax):
    lay=np.zeros_like(img)
    for _ in range(n):
        x,y=rng.uniform(0,W),rng.uniform(0,H*0.85); r=rng.uniform(rmin,rmax); a=rng.uniform(.15,amax)
        cv2.circle(lay,(int(x),int(y)),int(r),tuple(float(v)*a for v in hexc(col)),-1,cv2.LINE_AA)
    lay=cv2.GaussianBlur(lay,(0,0),1.6)
    return screen(img,lay)
def dust(img,rng,n,col):
    lay=np.zeros_like(img)
    for _ in range(n):
        x,y=rng.uniform(0,W),rng.uniform(0,H); r=rng.choice([1,1,1,2]); a=rng.uniform(.3,1)
        cv2.circle(lay,(int(x),int(y)),int(r),tuple(float(v)*a for v in hexc(col)),-1,cv2.LINE_AA)
    lay=cv2.GaussianBlur(lay,(0,0),.7)+cv2.GaussianBlur(lay,(0,0),4)*1.5
    return screen(img,lay)
def streaks(img,rng,n,col,ang):
    lay=np.zeros_like(img); t=np.deg2rad(ang)
    for _ in range(n):
        x,y=rng.uniform(-200,W),rng.uniform(0,H); L=rng.uniform(200,600); w=rng.choice([1,2,3])
        cv2.line(lay,(int(x),int(y)),(int(x+L*np.cos(t)),int(y-L*np.sin(t))),tuple(float(v)*rng.uniform(.2,.8) for v in hexc(col)),w,cv2.LINE_AA)
    return screen(img,cv2.GaussianBlur(lay,(0,0),2.5)*1.3)
def rays(img,cx,cy,col,n,rng,a=.25):
    ang=np.arctan2(yy-cy,xx-cx); m=np.zeros((H,W),np.float32)
    for _ in range(n):
        c=rng.uniform(0.3,2.8); w=rng.uniform(.02,.07)
        m+=np.exp(-((ang-c)/w)**2)*rng.uniform(.4,1)
    d=np.sqrt((xx-cx)**2+(yy-cy)**2); m*=np.exp(-d/(W*0.7))
    return screen(img,(m*a)[...,None]*hexc(col))
def fog(img,rng,col,a=.35,scale=60):
    n=rng.random((H//scale+3,W//scale+3)).astype(np.float32)
    n=cv2.resize(n,(W,H),interpolation=cv2.INTER_CUBIC); n=cv2.GaussianBlur(n,(0,0),scale*.6)
    n=(n-n.min())/(n.max()-n.min()+1e-6)
    return img*(1-a*n[...,None])+a*n[...,None]*hexc(col)
def clouds(img,rng,col,a=.5):
    out=img
    for s,aa in [(90,a),(40,a*.6),(18,a*.35)]:
        out=fog(out,rng,col,aa,s)
    return out
def shards(img,rng,n,col):
    lay=np.zeros_like(img)
    for _ in range(n):
        cx,cy=rng.uniform(0,W),rng.uniform(0,H*.8); s=rng.uniform(20,90)
        pts=np.array([[cx+rng.uniform(-s,s),cy+rng.uniform(-s,s)] for _ in range(3)],np.int32)
        cv2.fillPoly(lay,[pts],tuple(float(v)*rng.uniform(.15,.5) for v in hexc(col)),cv2.LINE_AA)
        cv2.polylines(lay,[pts],True,tuple(float(v)*.8 for v in hexc(col)),1,cv2.LINE_AA)
    return screen(img,cv2.GaussianBlur(lay,(0,0),rng.uniform(.5,2)))
def voxels(img,rng,cols,fogc):
    lay=img.copy(); s=rng.choice([34,40,46])
    for row in range(-2,16):
        for col in range(-2,24):
            if rng.random()<.42: continue
            x=col*s*1.0+(row%2)*s*.5; y=H*.45+row*s*.29-rng.integers(0,3)*s*.5
            h=s*.5; c=hexc(cols[rng.integers(0,len(cols))])
            top=np.array([[x,y],[x+s/2,y-h/2],[x+s,y],[x+s/2,y+h/2]],np.int32)
            l=np.array([[x,y],[x+s/2,y+h/2],[x+s/2,y+h*1.5],[x,y+h]],np.int32)
            r=np.array([[x+s,y],[x+s/2,y+h/2],[x+s/2,y+h*1.5],[x+s,y+h]],np.int32)
            depth=np.clip((y-H*.3)/(H*.7),0,1)
            cv2.fillPoly(lay,[top],tuple(float(v)*(.55+.45*depth) for v in c),cv2.LINE_AA)
            cv2.fillPoly(lay,[l],tuple(float(v)*(.35+.3*depth) for v in c),cv2.LINE_AA)
            cv2.fillPoly(lay,[r],tuple(float(v)*(.25+.25*depth) for v in c),cv2.LINE_AA)
    f=np.clip(1-(yy-H*.25)/(H*.6),0,1)[...,None]
    return lay*(1-f*.7)+f*.7*img
def ridge(img,rng,col,base,amp):
    xs=np.arange(W); y=base+np.cumsum(rng.normal(0,amp,W)); y=cv2.GaussianBlur(y.reshape(1,-1).astype(np.float32),(0,0),12).ravel()
    m=(yy>y[None,:]).astype(np.float32); m=cv2.GaussianBlur(m,(0,0),1.5)[...,None]
    return img*(1-m)+m*hexc(col)
def grid(img,col,a=.35,horizon=.55):
    lay=np.zeros_like(img); hz=int(H*horizon)
    for i in range(-30,31):
        cv2.line(lay,(W//2,hz),(int(W/2+i*60),H),tuple(float(v)*a for v in hexc(col)),1,cv2.LINE_AA)
    k=1.0
    for j in range(1,14):
        y=int(hz+(H-hz)*(j/13)**2); cv2.line(lay,(0,y),(W,y),tuple(float(v)*a for v in hexc(col)),1,cv2.LINE_AA)
    m=np.clip((yy-hz)/(H-hz),0,1)[...,None]
    return screen(img,cv2.GaussianBlur(lay,(0,0),.8)*m)
def lightning(img,rng,col):
    lay=np.zeros_like(img); x,y=rng.uniform(W*.3,W*.9),0
    pts=[(x,y)]
    while y<H*.7:
        x+=rng.normal(0,22); y+=rng.uniform(15,35); pts.append((x,y))
    for a,b in zip(pts,pts[1:]):
        cv2.line(lay,(int(a[0]),int(a[1])),(int(b[0]),int(b[1])),tuple(float(v) for v in hexc(col)),2,cv2.LINE_AA)
    return screen(img,cv2.GaussianBlur(lay,(0,0),1)+cv2.GaussianBlur(lay,(0,0),9)*2.5)
def rain(img,rng,col,n=500):
    lay=np.zeros_like(img)
    for _ in range(n):
        x,y=rng.uniform(0,W),rng.uniform(0,H); L=rng.uniform(8,22)
        cv2.line(lay,(int(x),int(y)),(int(x-L*.25),int(y+L)),tuple(float(v)*rng.uniform(.2,.6) for v in hexc(col)),1,cv2.LINE_AA)
    return screen(img,lay)
def finish(img,rng):
    img=np.clip(img,0,1)
    g=rng.normal(0,.018,(H,W,1)).astype(np.float32); img=img+g
    v=1-.55*(((xx-W/2)/(W*.75))**2+((yy-H*.45)/(H*.85))**2)[...,None]; img*=np.clip(v,0.25,1)
    b=np.clip((yy-H*.55)/(H*.45),0,1)[...,None]; img*=1-.55*b
    return (np.clip(img,0,1)*255).astype(np.uint8)

def base(c1,c2):
    t=(yy/H)[...,None]; return hexc(c1)*(1-t)+hexc(c2)*t

P={ # slug: (top, bottom, glow1, glow2, motif)
 'steam':('#14304f','#050a12','#2a75bb','#66c0f4','city'),
 'epicgames':('#1f2430','#050608','#64748b','#e5e7eb','city'),
 'battlenet':('#0b3350','#03101a','#0ea5e9','#7dd3fc','city'),
 'ea':('#3b0d0d','#0d0404','#f97316','#fdba74','city'),
 'uplay':('#1b1747','#06051a','#6366f1','#a5b4fc','city'),
 'socialclub':('#3a2205','#0c0702','#eab308','#fde047','city'),
 'telegram':('#0c4a6e','#04111d','#38bdf8','#e0f2fe','sky'),
 'riot':('#4a0a14','#0f0306','#ff4655','#fda4af','shards'),
 'fortnite':('#3b1470','#0a0418','#a855f7','#93c5fd','storm'),
 'mihoyo':('#5a3208','#0e0702','#fbbf24','#c4b5fd','stars'),
 'supercell':('#123a8a','#040b20','#f59e0b','#fde68a','sparkle'),
 'roblox':('#2b3648','#070b14','#94a3b8','#60a5fa','voxel'),
 'minecraft':('#123d22','#030d06','#4ade80','#a3e635','voxel'),
 'world-of-tanks':('#34331a','#0a0a05','#a3a35a','#fde68a','battle'),
 'wot-blitz':('#4a2c08','#0d0803','#f59e0b','#fcd34d','battle'),
 'escape-from-tarkov':('#26231f','#080706','#a8a29e','#e7e5e4','rain'),
 'warface':('#3a1d0a','#0b0604','#f97316','#fdba74','embers'),
}
VOX={'roblox':['#ef4444','#3b82f6','#22c55e','#facc15','#94a3b8'],'minecraft':['#4ade80','#7c4a1e','#6b7280','#a16207','#67e8f9']}
N=4
out=sys.argv[1]
for slug,(t,b,g1,g2,m) in P.items():
    os.makedirs(f'{out}/{slug}',exist_ok=True)
    for v in range(N):
        rng=np.random.default_rng(abs(hash((slug,v)))%2**32 if False else sum(map(ord,slug))*31+v*977)
        img=base(t,b)
        img=glow(img,rng.uniform(W*.55,W*.95),rng.uniform(-40,H*.3),rng.uniform(260,420),g1,.85)
        img=glow(img,rng.uniform(0,W*.4),rng.uniform(H*.1,H*.5),rng.uniform(180,300),g2,.35)
        if m=='city':
            img=rays(img,W*rng.uniform(.6,.9),-30,g2,6,rng,.35); img=grid(img,g1,.4,rng.uniform(.5,.62)); img=streaks(img,rng,26,g2,rng.choice([8,14,-10])); img=bokeh(img,rng,26,g1,4,16,.5)
        elif m=='sky':
            img=clouds(img,rng,'#bae6fd',.45); img=rays(img,W*.8,-40,'#e0f2fe',7,rng,.45); img=bokeh(img,rng,30,g2,3,12,.5)
        elif m=='shards':
            img=fog(img,rng,'#3f0a12',.4,70); img=shards(img,rng,18,g1); img=rays(img,W*.85,H*.2,g2,5,rng,.3); img=dust(img,rng,180,g2)
        elif m=='storm':
            img=clouds(img,rng,'#6d28d9',.55); img=lightning(img,rng,'#e0e7ff'); img=bokeh(img,rng,20,g2,3,10,.5); img=dust(img,rng,120,'#e9d5ff')
        elif m=='stars':
            img=clouds(img,rng,'#7c3aed',.25); img=dust(img,rng,420,'#fff7ed'); img=bokeh(img,rng,26,g1,3,14,.6); img=rays(img,W*.75,H*.15,g1,6,rng,.3)
        elif m=='sparkle':
            img=rays(img,W*.7,-20,g2,8,rng,.4); img=bokeh(img,rng,40,g1,4,18,.6); img=dust(img,rng,220,'#fef3c7')
        elif m=='voxel':
            img=voxels(img,rng,VOX[slug],g1); img=fog(img,rng,b,.25,80); img=dust(img,rng,120,g2)
        elif m=='battle':
            img=fog(img,rng,'#57534e',.5,70); img=ridge(img,rng,'#0d0c07',H*rng.uniform(.6,.7),2.2); img=dust(img,rng,260,g2); img=rays(img,W*.85,H*.3,g2,5,rng,.25)
        elif m=='rain':
            img=fog(img,rng,'#57534e',.55,60); img=ridge(img,rng,'#0b0a09',H*rng.uniform(.62,.72),1.6); img=rain(img,rng,'#d6d3d1',600); img=glow(img,W*rng.uniform(.2,.8),H*.55,120,'#fde68a',.25)
        elif m=='embers':
            img=fog(img,rng,'#44403c',.55,60); img=dust(img,rng,300,'#fb923c'); img=bokeh(img,rng,24,g1,3,12,.6); img=ridge(img,rng,'#0b0604',H*.72,1.8)
        im=finish(img,rng)
        cv2.imwrite(f'{out}/{slug}/{v+1}.webp',im,[cv2.IMWRITE_WEBP_QUALITY,78])
print('ok')
