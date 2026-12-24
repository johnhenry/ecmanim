# Regenerates euler-points.json: python3 generate.py > euler-points.json (needs numpy).
# The loop below is Manim CE StreamLines.__init__ (manim/mobject/vector_field.py at 3e19ee0, MIT),
# reduced to the part that computes each line's points.

import numpy as np, json
from math import ceil
RIGHT=np.array([1.,0,0]);UP=np.array([0,1.,0]);OUT=np.array([0,0,1.])
def ce(func,x_range,y_range,dt,virtual_time,max_anchors=100,padding=3,noise_factor=None,n_repeats=1):
    ranges=[list(x_range),list(y_range),[0,0]]
    for i in range(3):
        if len(ranges[i])==2: ranges[i]+=[0.5]
        ranges[i][1]+=ranges[i][2]
    xr,yr,zr=ranges
    nf=noise_factor if noise_factor is not None else yr[2]/2
    hn=nf/2
    rng=np.random.default_rng(0)
    starts=np.array([(x-hn)*RIGHT+(y-hn)*UP+(z-hn)*OUT+nf*rng.random(3)
        for n in range(n_repeats) for x in np.arange(*xr) for y in np.arange(*yr) for z in np.arange(*zr)])
    def outside(p):
        return (p[0]<xr[0]-padding or p[0]>xr[1]+padding-xr[2] or p[1]<yr[0]-padding or p[1]>yr[1]+padding-yr[2]
                or p[2]<zr[0]-padding or p[2]>zr[1]+padding-zr[2])
    max_steps=ceil(virtual_time/dt)+1
    out=[]
    for point in starts:
        pts=[point]
        for _ in range(max_steps):
            last=pts[-1]; new=last+dt*func(last)
            if outside(new): break
            pts.append(new)
        step=max(1,int(len(pts)/max_anchors))
        out.append([list(map(float,p)) for p in pts[::step]])
    return out
rot=lambda p: np.array([-p[1],p[0],0.])
grow=lambda p: np.array([p[0],p[1],0.])*3
r={"rotation":ce(rot,[-1,1,1],[-1,1,1],0.1,0.5),
   "leaving":ce(grow,[-1,1,1],[0,0,1],0.1,3,padding=1),
   "thinned":ce(rot,[0,0,1],[1,1,1],0.01,3,max_anchors=10),
   "first3":[float(v) for v in np.random.default_rng(0).random(3)]}
print(json.dumps(r,separators=(",",":")))
