#!/usr/bin/env python3
"""Rebuild the reviewed Demos & Outtakes catalogue from verified private downloads.

python3 tools/import-demos.py --manifest /private/raw/manifest.json
The raw files and their manifest are never copied into Git. The existing library
is replaced only after the complete staged collection passes check-library.py.
"""
from __future__ import annotations
import argparse,csv,hashlib,json,os,shutil,subprocess,sys,tempfile
from datetime import date
from pathlib import Path
sys.dont_write_bytecode=True
from music_library import audio_info, json_text
ROOT=Path(__file__).resolve().parent.parent

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest',type=Path,required=True)
    args=parser.parse_args();manifest=args.manifest.expanduser().resolve()
    sources={str(x['id']):x for x in json.loads(manifest.read_text())}
    with (ROOT/'music/catalog/demos-and-outtakes.csv').open(newline='') as f: rows=list(csv.DictReader(f))
    assert rows and [int(r['position']) for r in rows]==list(range(1,len(rows)+1)), 'Catalogue positions must be consecutive'
    for row in rows:
        item=sources[row['reverbnationId']];source=manifest.parent/item['file']
        if not item.get('verified'):raise ValueError(f"Source not verified: {row['title']}")
        if hashlib.sha256(source.read_bytes()).hexdigest()!=item['sha256']:raise ValueError(f"Source hash mismatch: {row['title']}")
    with tempfile.TemporaryDirectory(prefix='ld-demos-import-') as tmp:
        stage=Path(tmp);music=stage/'music';music.mkdir();batch=stage/'batch';batch.mkdir()
        shutil.copytree(ROOT/'music/lyrics',music/'lyrics')
        (music/'art').mkdir()
        for size in (600,300):shutil.copyfile(ROOT/f'music/art/demos-and-outtakes-{size}.jpg',music/f'art/demos-and-outtakes-{size}.jpg')
        album={'id':'demos-and-outtakes','title':'Demos & Outtakes','artist':'Liam Dullaghan','edition':'Demos, outtakes and live recordings','year':None,'originalYear':None,'genre':'Singer/Songwriter','art':'art/demos-and-outtakes-600.jpg','artSmall':'art/demos-and-outtakes-300.jpg','trackCount':len(rows)}
        data={'schema':1,'library':'Liam Dullaghan — Demos & Outtakes','updated':date.today().isoformat(),'albums':[album],'tracks':[],'playlists':[]}
        (music/'library.json').write_text(json_text(data))
        for row in rows:
            source=manifest.parent/sources[row['reverbnationId']]['file'];target=batch/f"{int(row['position']):03d}-{row['slug']}.mp3"
            _,tags,_=audio_info(source)
            # Catalogue numbers must win over an original upload's track tag.
            if tags.get('track') or tags.get('tracknumber'):
                subprocess.run(['ffmpeg','-nostdin','-v','error','-i',str(source),'-map','0:a:0','-c:a','copy','-map_metadata','-1',str(target)],check=True,timeout=120)
            else:
                try:os.link(source,target)  # Immutable, read-only input; importer never edits it.
                except OSError:shutil.copyfile(source,target)
        subprocess.run([sys.executable,str(ROOT/'tools/add-song.py'),'--library',str(music/'library.json'),'--catalog',str(ROOT/'music/catalog/demos-and-outtakes.csv'),'--album','Demos & Outtakes','--artist','Liam Dullaghan',str(batch)],check=True,timeout=3600)
        data=json.loads((music/'library.json').read_text());by_id={t['id']:t for t in data['tracks']}
        data['playlists']=[{'id':ident,'title':title,'tracks':[r['slug'] for r in rows if r['kind']==kind]} for ident,title,kind in [('making-history-early-versions','Making History early versions','early-version'),('live-in-oslo','Live in Oslo','live'),('covers','Covers','cover')]]
        for row in rows:
            # Reuse approved album lyric files; do not create a duplicate under
            # an earlier title. Covers have no lyric path under any circumstances.
            track=by_id[row['slug']]
            if row.get('lyrics') and row['kind']!='cover':track['lyrics']=row['lyrics']
            else:track.pop('lyrics',None)
        (music/'library.json').write_text(json_text(data))
        subprocess.run([sys.executable,str(ROOT/'tools/check-library.py'),'--library',str(music/'library.json'),'--site-root',str(stage)],check=True,timeout=600)
        total=sum(f.stat().st_size for f in (music/'audio').glob('*.mp3'))
        if total>800_000_000:raise ValueError(f'Audio exceeds review threshold: {total/1e6:.2f} MB')
        destination=ROOT/'music/audio';destination.mkdir(exist_ok=True)
        for f in (music/'audio').glob('*.mp3'):os.replace(f,destination/f.name)
        # The old album master is explicitly excluded from this collection.
        (destination/'what-if-we-win.mp3').unlink(missing_ok=True)
        os.replace(music/'library.json',ROOT/'music/library.json')
        print(f'Rebuilt {len(rows)} tracks; {total/1e6:.2f} MB audio. Run tools/check-library.py once more against the complete site.')

if __name__=='__main__':main()
