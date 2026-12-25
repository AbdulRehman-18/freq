"""Bounded, explicit opt-in real provider verification for FREQ's 10 Indian
language profiles. Four calls per target maximum, forty total. Uses only
locally synthesized fictional voices (English where a locale is unavailable),
actual local FREQ upload/job/worker/media flow, and no real family or hosted data.
No charges outside the existing prepaid credit balance are authorized.
"""
import argparse, json, os, re, subprocess, sys, tempfile
from pathlib import Path
from uuid import uuid4

root=Path(__file__).resolve().parents[1]
os.chdir(root);sys.path.insert(0,str(root))
from backend.language_support import LANGS,PROFILES,caption_targets

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--stored-key',action='store_true')
parser.add_argument('--prepaid-confirmed',action='store_true')
parser.add_argument('--languages',nargs='+',choices=LANGS[1:],default=LANGS[1:])
parser.add_argument('--max-calls',type=int,default=40)
args=parser.parse_args()
selected=list(dict.fromkeys(args.languages))
if not (os.environ.get('FREQ_ALLOW_LIVE_SYNTHETIC')=='1' and args.prepaid_confirmed and 1<=args.max_calls<=40 and len(selected)*4<=args.max_calls):
    raise SystemExit('Not run: explicit live synthetic + prepaid confirmation and adequate bounded call budget required.')
if args.stored_key and not os.environ.get('SARVAM_API_KEY'):
    p=root/'.env.supabase.local'
    if not p.is_file() or p.is_symlink() or p.stat().st_mode & 0o777 != 0o600:
        raise SystemExit('Expected owner-only FREQ credential file.')
    keys=[v.split('=',1)[1].strip().strip('"\'') for v in p.read_text().splitlines() if v.startswith('SARVAM_API_KEY=')]
    if len(keys)!=1 or not keys[0]: raise SystemExit('Expected exactly one stored Sarvam key.')
    os.environ['SARVAM_API_KEY']=keys[0]
if not os.environ.get('SARVAM_API_KEY'): raise SystemExit('No authorized Sarvam key.')
for name in ('HOSTED','DATABASE_URL','SUPABASE_URL','SUPABASE_SERVICE_KEY','SUPABASE_ANON_KEY','PUBLIC_ORIGIN','FREQ_RENDER_PROFILE'):
    os.environ.pop(name,None)
# Use only verified existing OS voices, never download voices or record a person.
voices={
    'hi-IN':('Lekha','यह एक परीक्षण है। बगीचे में तीन फूल हैं।'),
    'kn-IN':('Soumya','ಇದು ಒಂದು ಪರೀಕ್ಷೆ. ತೋಟದಲ್ಲಿ ಮೂರು ಹೂವುಗಳಿವೆ.'),
    'bn-IN':('Piya','এটি একটি পরীক্ষা। বাগানে তিনটি ফুল আছে।'),
    'ta-IN':('Vani','இது ஒரு சோதனை. தோட்டத்தில் மூன்று பூக்கள் உள்ளன.'),
    'te-IN':('Geeta','ఇది ఒక పరీక్ష. తోటలో మూడు పువ్వులు ఉన్నాయి.'),
    'en-IN':('Aman','This is a fictional test. Three flowers grow in the garden.'),
}
script_ranges={'en-IN':r'[A-Za-z]','hi-IN':r'[\u0900-\u097f]','mr-IN':r'[\u0900-\u097f]','kn-IN':r'[\u0c80-\u0cff]','bn-IN':r'[\u0980-\u09ff]','gu-IN':r'[\u0a80-\u0aff]','pa-IN':r'[\u0a00-\u0a7f]','ta-IN':r'[\u0b80-\u0bff]','te-IN':r'[\u0c00-\u0c7f]','ml-IN':r'[\u0d00-\u0d7f]','od-IN':r'[\u0b00-\u0b7f]'}
def script_ok(code,text):return bool(isinstance(text,str) and re.search(script_ranges[code],text))
class SmokeStop(Exception):pass
calls=[];verified=[]

try:
    with tempfile.TemporaryDirectory(prefix='freq-language-smoke-') as work:
        temp=Path(work);os.environ['DATA_DIR']=str(temp/'db');os.environ['DIST_DIR']=str(temp/'no-static')
        from backend import api, worker
        import httpx
        from fastapi.testclient import TestClient
        # Preflight local fictional inputs before spending a single credit.
        available=subprocess.check_output(['say','-v','?'],text=True,timeout=10)
        voice_names={line.split()[0] for line in available.splitlines() if line.strip()}
        inputs={}
        for target in selected:
            source=target if target in voices and voices[target][0] in voice_names else 'en-IN'
            if source not in inputs:
                voice_file=temp/(source+'.aiff');name,phrase=voices[source]
                try:
                    if name not in voice_names:raise SmokeStop('Required installed local voice missing.')
                    subprocess.run(['say','-v',name,'-o',str(voice_file),phrase],capture_output=True,check=True,timeout=15)
                    duration=float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',str(voice_file)],text=True,timeout=10).strip())
                    if not 0.2<=duration<=15 or not voice_file.is_file() or voice_file.stat().st_size>2_000_000:raise SmokeStop('Local synthetic clip outside bounded size/duration.')
                    inputs[source]=(voice_file.read_bytes(),duration,'audio/aiff','fictional.aiff')
                except (OSError,subprocess.SubprocessError,ValueError,SmokeStop):
                    if source!='en-IN':
                        raise SmokeStop('Installed native voice could not generate the short fixture: '+source)
                    clip=(root/'samples/mum.mp3').read_bytes()
                    duration=float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',str(root/'samples/mum.mp3')],text=True,timeout=10).strip())
                    if not 0.2<=duration<=15 or not 0<len(clip)<=2_000_000:raise SmokeStop('Bundled synthetic English fixture invalid.')
                    inputs[source]=(clip,duration,'audio/mpeg','fictional.mp3')
        print('Preflight: short local fictional sources',','.join(inputs),'targets',','.join(selected),'max provider calls',args.max_calls,flush=True)
        client=TestClient(api.app,headers={'authorization':'Bearer '+uuid4().hex,'x-freq':'1'})
        original=worker.httpx.post
        for target in selected:
            source=target if target in inputs else 'en-IN'
            clip,duration,mime,filename=inputs[source]
            target_calls=[];transition={};usage={}
            translation_targets=caption_targets(source,target)
            if len(translation_targets)!=1:raise SmokeStop('Unexpected language pair budget.')
            expected=['speech-to-text','translate','v2/chat/completions','text-to-speech']
            def bounded_post(url,**kwargs):
                prefix='https://api.sarvam.ai/';path=url.removeprefix(prefix)
                if not url.startswith(prefix) or len(target_calls)>=4 or len(calls)>=args.max_calls or path!=expected[len(target_calls)]:raise SmokeStop('Unexpected, repeated or over-budget provider request blocked.')
                body=kwargs.get('json',{});form=kwargs.get('data',{})
                if path=='speech-to-text' and (form.get('language_code')!=source or form.get('model')!='saaras:v4'):raise SmokeStop('Incorrect ASR language/model.')
                if path=='translate' and (body.get('source_language_code')!=source or body.get('target_language_code')!=translation_targets[0] or body.get('model')!='sarvam-translate:v1'):raise SmokeStop('Incorrect translation language/model.')
                if path=='text-to-speech' and (body.get('language_code')!=target or body.get('model')!='bulbul:v3' or not transition.get('line') or body.get('text')!=transition['line']):raise SmokeStop('TTS is not the actual validated selected localized transition.')
                target_calls.append(path);calls.append((target,path))
                try:res=original(url,**kwargs)
                except httpx.HTTPError as exc:raise SmokeStop('Provider network failure: '+type(exc).__name__) from None
                print(target,path,'HTTP',res.status_code,flush=True)
                if not res.is_success:raise SmokeStop('Provider rejected '+target+' '+path+' (HTTP '+str(res.status_code)+'); no retry/top-up.')
                try:value=res.json()
                except ValueError:raise SmokeStop('Non-JSON provider response; stopped.') from None
                if path=='speech-to-text' and not script_ok(source,value.get('transcript','')):raise SmokeStop('ASR response had no expected source-script text: '+source)
                if path=='translate' and not script_ok(translation_targets[0],value.get('translated_text','')):raise SmokeStop('Translation had no expected target-script text: '+translation_targets[0])
                if path=='v2/chat/completions':
                    try:
                        payload=json.loads(body['messages'][1]['content']);pick=json.loads(value['choices'][0]['message']['content'])
                        if pick['id']!=payload['id'] or type(pick['choice']) is not int or pick['choice'] not in payload['allowed_choices']:raise ValueError('invalid choice')
                        transition['line']=payload['options'][pick['choice']]
                        if not script_ok(target,transition['line']):raise ValueError('invalid script')
                        usage.update({k:v for k,v in value.get('usage',{}).items() if k in ('prompt_tokens','completion_tokens','total_tokens') and type(v) is int})
                    except (ValueError,TypeError,KeyError,IndexError):raise SmokeStop('Model did not return a valid grounded localized transition: '+target) from None
                if path=='text-to-speech' and not value.get('audios'):raise SmokeStop('Empty TTS audio: '+target)
                return res
            worker.httpx.post=bounded_post
            s=client.post('/stations',json=dict(name='Fictional '+target,freq=99.8,zone='UTC',alarm='20:00',lang=target));s.raise_for_status();sid=s.json()
            d=client.post(f'/stations/{sid}/drops',files={'audio':(filename,clip,mime)},data={'request_id':str(uuid4()),'consent':'true','lang':source});d.raise_for_status();drop=d.json()
            eid=client.post(f'/stations/{sid}/episodes').json();worker.tick(False)
            ep=client.get('/episodes/'+eid);ep.raise_for_status();parts=json.loads(ep.json()['manifest'])
            speech=next((p for p in parts if p['id']==drop),{});narration=next((p for p in parts if p['id']=='host-'+drop),{});cap=speech.get('captions',{})
            checks={'source_asr':script_ok(source,cap.get(source,'')),'target_caption':script_ok(target,cap.get(target,'')),'english_caption':script_ok('en-IN',cap.get('en-IN','')),'selected_transition':bool(transition.get('line')),'localized_host_audio':bool(narration and narration.get('captions',{}).get(target)==transition.get('line') and 0<narration['end']-narration['start']<=20 and narration['end']==speech.get('start')),'bounded_caption_set':set(cap)=={source,*translation_targets},'four_calls':target_calls==expected}
            media=client.get('/audio/'+eid)
            decoded=subprocess.run(['ffmpeg','-v','error','-nostdin','-i','pipe:0','-f','null','-'],input=media.content,capture_output=True,timeout=30) if media.is_success else None
            checks['decodable_episode']=bool(decoded and decoded.returncode==0)
            receipt={'broadcast':target,'source':source,'native_input_verified':source==target,'fixture_seconds':round(duration,2),'host_seconds':round(narration['end']-narration['start'],2) if narration else 0,'checks':checks,'chat_usage':usage}
            verified.append(receipt);print('LANGUAGE_RECEIPT',json.dumps(receipt,ensure_ascii=False),flush=True)
            if not all(checks.values()):raise SmokeStop('Incomplete real episode for '+target+'; no further calls.')
except SmokeStop as exc:
    print('STOP:',str(exc),flush=True);raise SystemExit(1)
finally:
    print('Real provider requests attempted:',len(calls),'of',args.max_calls,flush=True)
    print('Fully verified target languages:',','.join(r['broadcast'] for r in verified if all(r['checks'].values())) or 'none',flush=True)
    print('Native-language source ASR verified:',','.join(r['source'] for r in verified if r['native_input_verified'] and r['checks']['source_asr']) or 'none',flush=True)
    print('Disposable synthetic data released. No actual user recordings, hosted DB, payment or top-up.',flush=True)
