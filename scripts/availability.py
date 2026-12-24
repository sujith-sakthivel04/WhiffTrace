"""Is it worth asking only people who can answer? Six invitations per simulated case.
Adapted from a ChatGPT-written experiment, with new seeds and two harder conditions:
people who smell it reply more often, and 30% of "I'm available" ticks are wrong.
Reply chances (15/50/90%) are invented, not measured.
Run: python -m scripts.availability --cases 200 --workers 2"""
import argparse
import json
from multiprocessing import Pool
import sys
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path.cwd()))
from app.engine import Case, Report, TURN_P, TURNS, make_grid, exposure, p_smell, entropy
from app.simulate import World

def estimate(grid,post):
    best=grid[post.argmax()]
    mask=np.linalg.norm(grid-best,axis=1)<1.5
    return np.average(grid[mask],weights=post[mask],axis=0)

def rank_scores(likelihood, h_likelihood, j):
    # Match Case._chances: retain the smallest region carrying 99.5% of mass.
    post=j.sum((0,2))
    order=np.argsort(-post)
    keep=order[:np.searchsorted(np.cumsum(post[order]),.995)+1]
    z=np.zeros_like(j)
    z[:,keep,:]=j[:,keep,:]
    a=z.ravel()/z.sum()
    mu=likelihood@a
    noise=h_likelihood@a
    return np.maximum(0,entropy(mu)-noise)

def run(seed):
    w=World(np.random.default_rng(seed),hours=6)
    t=14400.
    g=make_grid(0,0)
    people=np.random.default_rng(seed+1).uniform(-9,9,(150,2))
    ans=np.array([w.report(*p,t).smell for p in people],bool)
    first=next((i for i,y in enumerate(ans) if y),0)
    start=np.argsort(np.linalg.norm(people-people[first],axis=1))[:8]
    # One random draw per person, independent of policy and simulated answer.
    r=np.random.default_rng(seed+2)
    prior=r.choice([.15,.5,.9],size=len(people),p=[.3,.4,.3])
    draw=r.random(len(people))
    rand_order=r.permutation(len(people))
    # Precompute identical per-candidate likelihoods across policies.
    probs=np.stack([p_smell(exposure(g,people[:,0],people[:,1],t,w.measured.turned(a))) for a in TURNS],axis=1)
    p=probs.reshape(len(people),-1)
    hp=entropy(p)
    j=np.broadcast_to(TURN_P[:,None,None],probs.shape[1:]).copy()
    for i in start:
        j*=probs[i] if ans[i] else 1-probs[i]
    j/=j.sum()
    def state_err(j):
        return float(np.linalg.norm(estimate(g,j.sum((0,2)))-w.source))
    if seed==810000:
        base=Case([Report(*people[i],t,bool(ans[i])) for i in start],w.measured,g)
        assert np.max(np.abs(j-base.joint))<1e-10
        mu,n=base._chances(people,t)
        assert np.max(np.abs(rank_scores(p,hp,j)-(entropy(mu)-n)))<1e-9
    initial=state_err(j)
    def policy(label,reachable,prior=prior):
        J=j.copy(); used=np.zeros(len(people),bool);used[start]=True
        replies=0; info=0.
        for _ in range(6):
            gains=rank_scores(p,hp,J)
            if label=="random": i=next(i for i in rand_order if not used[i])
            elif label=="available_only":
                i=max((i for i in rand_order if not used[i]),key=lambda i:prior[i])
            elif label=="high_available_gain":
                valid=~used & (prior==prior[~used].max())
                i=int(np.argmax(np.where(valid,gains,-np.inf)))
            else:
                score=gains*prior if label=="reach_weighted" else gains.copy()
                score[used]=-np.inf; i=int(score.argmax())
            used[i]=True
            if reachable[i]:
                replies+=1
                info+=float(gains[i])
                J*=probs[i] if ans[i] else 1-probs[i]
                J/=J.sum()
        return {'replies':replies,'error_km':state_err(J),'sum_selected_gain_nats':info}
    r2=np.random.default_rng(seed+3)
    return {'seed':seed,'initial_error_km':initial,
        'informative':{k:policy(k,draw<prior) for k in ['legacy','reach_weighted','random','available_only','high_available_gain']},
        'smellers_reply_more':{k:policy(k,draw<np.where(ans,np.minimum(prior*1.5,.97),prior*.7)) for k in ['legacy','random','high_available_gain']},
        'unreliable_ticks':{k:policy(k,draw<prior,np.where(r2.random(150)<.3,r2.choice([.15,.5,.9],150),prior)) for k in ['legacy','high_available_gain']},
        'uninformative':{k:policy(k,draw<.5) for k in ['legacy','reach_weighted']}}

def summarize(rows):
    out={}
    for m in ('informative','smellers_reply_more','unreliable_ticks','uninformative'):
        for k in rows[0][m]:
            e=np.array([r[m][k]['error_km'] for r in rows]); out[m+'/'+k]=dict(replies=round(np.mean([r[m][k]['replies'] for r in rows]),2),median_err=round(float(np.median(e)),2),within2=int((e<=2).sum()),mean_err=round(float(e.mean()),2))
    out['start_median']=round(float(np.median([r['initial_error_km'] for r in rows])),2)
    return out

if __name__=='__main__':
    ap=argparse.ArgumentParser();ap.add_argument('--cases',type=int,default=120);ap.add_argument('--workers',type=int,default=4)
    ap.add_argument('--base',type=int,default=840000);a=ap.parse_args()
    with Pool(a.workers) as pool:
        rows=[]
        for row in pool.imap(run,range(a.base,a.base+a.cases)):
            rows.append(row)
            if len(rows)%20==0:print('completed',len(rows),file=sys.stderr,flush=True)
    out=summarize(rows); print(json.dumps(out,indent=1)); json.dump(out,open('results/availability.json','w'),indent=1)
