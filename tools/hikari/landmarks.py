"""Second, top-down pass over each actor in the original movie frames.

It needs a local ViTPose+ checkpoint. Its outputs are indexed by the same
detector boxes used for assignment, so swapping methods cannot swap IDs.
The name anchors in labels.py were checked against these head points.
"""
import argparse
import subprocess
from pathlib import Path

import numpy as np

from paths import work


def measure(movie, checkpoint, device):
    import torch
    from transformers import AutoProcessor, VitPoseForPoseEstimation

    processor = AutoProcessor.from_pretrained(checkpoint, local_files_only=True)
    model = VitPoseForPoseEstimation.from_pretrained(checkpoint, local_files_only=True).eval().to(device)
    directory=work / "landmarks"
    directory.mkdir(exist_ok=True)
    images, boxes, frames = [], [], []
    def flush():
        if not images: return
        inputs = processor(images, boxes=boxes, return_tensors="pt").to(device)
        with torch.no_grad():
            output=model(**inputs,dataset_index=torch.zeros(sum(map(len,boxes)),dtype=torch.long,device=device))
        result=processor.post_process_pose_estimation(output,boxes=boxes)
        for (n,indices,count),people in zip(frames,result,strict=True):
            k=np.zeros((count,17,3),np.float32)
            for i,p in zip(indices,people,strict=True):
                k[i,:,:2]=p["keypoints"].cpu().numpy()*.4
                k[i,:,2]=p["scores"].cpu().numpy()
            np.save(directory/f'{n:04}.npy',k)
        images.clear();boxes.clear();frames.clear()
    cmd=["ffmpeg","-nostdin","-v","error","-threads","3","-ss","4206.241","-i",str(movie),
         "-an","-sn","-frames:v","2772","-fps_mode","passthrough","-pix_fmt","rgb24","-f","rawvideo","-"]
    if device=="mps":cmd[1:1]=["-hwaccel","videotoolbox"]
    with subprocess.Popen(cmd,stdout=subprocess.PIPE) as source:
        for n in range(2772):
            raw=source.stdout.read(1920*1080*3)
            if len(raw)!=1920*1080*3: raise ValueError(f"Source ended at {n}")
            with np.load(work/"poses"/f"{n:04}.npz") as d:b=d["b"]
            indices=np.flatnonzero((b[:,4]>.18)&(b[:,3]-b[:,1]>28))
            if not len(indices):
                np.save(directory/f'{n:04}.npy',np.zeros((len(b),17,3),np.float32))
                continue
            rect=b[indices,:4]*2.5
            rect[:,2:]-=rect[:,:2]
            rect[:,:2]-=rect[:,2:]*[.05,.04]
            rect[:,2:]*=[1.1,1.08]
            frames.append((n,indices,len(b)))
            images.append(np.frombuffer(raw,np.uint8).reshape(1080,1920,3))
            boxes.append(rect.tolist())
            if sum(map(len,boxes))>=16:flush()
            if n%250==0:print(n,flush=True)
        flush()
        if source.wait():raise ValueError("Cannot read reference")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("movie",type=Path)
    parser.add_argument("--checkpoint",default="usyd-community/vitpose-plus-large")
    parser.add_argument("--device",default="cpu")
    args=parser.parse_args()
    measure(args.movie,args.checkpoint,args.device)
