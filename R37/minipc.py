#!/usr/bin/python3
"""R37 update for an existing Linux installation. No field traffic or service start."""
import argparse
import datetime
import fcntl
import grp
import hashlib
import http.client
import json
import os
from pathlib import Path
import pwd
import re
import shutil
import stat
import sqlite3
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
LIVE = Path('/opt/fairino-robotcel-hmi')
STORE = Path('/opt/fairino-hmi-backups')
PIN = Path('/etc/fairino-hmi-n9.mac')
CONFIG = Path('/etc/fairino-hmi.env')
SITE = Path('/etc/fairino-hmi-n9-session.json')
STATE = Path('/var/lib/fairino-hmi')
SOCKET = Path('/run/fairino-hmi-n9-input.sock')
LOCK = Path('/run/fairino-hmi-update.lock')
UNIT = 'fairino-hmi.service'
NODE = '/usr/bin/node'
CLEAN = {'PATH':'/usr/bin:/bin', 'LANG':'C.UTF-8', 'SYSTEMD_PAGER':''}

def require(condition, msg):
    if not condition:
        raise ValueError(msg)

def protected(path, directory=False):
    s = path.lstat()
    correct = stat.S_ISDIR(s.st_mode) if directory else stat.S_ISREG(s.st_mode) and s.st_nlink == 1
    require(correct and s.st_uid == 0 and not s.st_mode & 0o022,
            f'Controleer type, root-eigenaar en schrijfrechten van {path}')

def system(*args):
    return subprocess.check_output(['/usr/bin/systemctl','show', UNIT,'--no-pager',*args],
                                   env=CLEAN, text=True, timeout=8).strip()

def environment(text):
    # Only the simple assignments used by this release. Never source shell text.
    env = {}
    for line in text.splitlines():
        key, sep, val = line.strip().partition('=')
        if not key.startswith(('HMI_', 'FAIRINO_', 'M31_', 'WIELAND_', 'LONGUS_', 'PORT')):
            continue
        if key.startswith(('HMI_CAMERA_','HMI_VIDEO_')):
            continue
        require(sep and re.fullmatch('[A-Z0-9_]+',key) and key not in env,
                'Dubbele of ongeldige regel in het HMI-profiel.')
        val=val.strip()
        if len(val)>=2 and val[0]==val[-1] and val[0] in ('"',"'"):
            val=val[1:-1]
        env[key]=val
    return env

def package(root):
    entries={}
    for line in (root/'SHA256SUMS').read_text().splitlines():
        checksum, name = line.split('  ',1)
        if not name.startswith('HMI/'):
            continue
        rel=Path(name)
        require('..' not in rel.parts and name==rel.as_posix() and rel not in entries, 'Ongeldig bestandspad.')
        source=root/rel
        require(source.is_file() and not source.is_symlink() and source.resolve()==source,
                f'Geen gewoon pakketbestand · {rel}')
        require(hashlib.sha256(source.read_bytes()).hexdigest()==checksum, f'Bestandscontrole mislukt · {rel}')
        entries[rel]=checksum
    for name in ['tools/start-hmi.mjs','hmi/server.mjs','tools/check-install.mjs','hmi/n9-ei-local.sh']:
        require(Path('HMI')/name in entries,'Onvolledig pakket.')
    return entries

def stage(root, entries, dest):
    for rel,checksum in entries.items():
        data=(root/rel).read_bytes()
        require(hashlib.sha256(data).hexdigest()==checksum,'Bron tijdens kopie gewijzigd.')
        target=dest/rel.relative_to('HMI')
        target.parent.mkdir(parents=True,exist_ok=True)
        with target.open('xb') as f:
            f.write(data)
            os.fchmod(f.fileno(),0o755 if target.suffix=='.sh' else 0o644)
    (dest/'.n9-diagnostics-only').write_text('74600eeb\n')
    dest.chmod(0o755)

def points_difference(reference, exported):
    """Report differences in an exported file. This never approves a live table."""
    def rows(path):
        url=Path(path).resolve().as_uri()+'?mode=ro&immutable=1'
        conn=sqlite3.connect(url,uri=True,timeout=1)
        try:
            conn.execute('PRAGMA trusted_schema=OFF')
            conn.execute('PRAGMA query_only=ON')
            require(conn.execute("SELECT type FROM sqlite_master WHERE name='points'").fetchone()==('table',),
                    'Geen puntentabel in deze database.')
            cursor=conn.execute('SELECT * FROM points LIMIT 10001')
            cols=[v[0] for v in cursor.description]
            require('name' in cols and len(cols)==len(set(cols)),'Onbekende puntstructuur.')
            result={}
            for row in cursor:
                item=dict(zip(cols,row))
                name=item.pop('name')
                require(isinstance(name,str) and name and name not in result and len(result)<10000,
                        'Dubbele, ontbrekende of te veel punten in de export.')
                result[name]=item
            return result
        finally:
            conn.close()
    expected,actual=rows(reference),rows(exported)
    missing=sorted(expected.keys()-actual.keys())
    extras=actual.keys()-expected.keys()
    changed={k:sorted(f for f in expected[k].keys()|actual[k].keys() if
                     f not in expected[k] or f not in actual[k] or expected[k][f]!=actual[k][f])
             for k in sorted(expected.keys()&actual.keys()) if expected[k]!=actual[k]}
    print('Referentiepunten gelijk ·',len(expected)-len(missing)-len(changed),'van',len(expected),
          '· extra',len(extras),'· ontbreken',len(missing),'· gewijzigd',len(changed))
    for k in missing:print(k,'· ontbreekt')
    for k,fields in changed.items():print(k,'· afwijkende velden',ascii(', '.join(fields)))
    return missing,changed,len(extras)

def compare(program,table=None):
    """Compare local export files only, including exact newlines and binary data."""
    base=ROOT/'HMI/hmi/r37-host'
    manifest=json.loads((base/'dist/manifest.json').read_text())
    def match(kind,path,local,expected):
        data=local.read_bytes()
        require(hashlib.sha256(data).hexdigest()==expected,'Pakket wijkt af · '+kind)
        other=Path(path).read_bytes()
        actual=hashlib.sha256(other).hexdigest()
        print(kind,'· HMI',expected,'· export',actual)
        if kind=='Punttabel' and data!=other:
            try: points_difference(local,path)
            except (sqlite3.Error,ValueError):
                print('Geen vergelijkbare punten in deze export.')
        require(data==other,kind+' verschilt. De bestandsnaam alleen is onvoldoende.')
    match('Lua',program,base/'dist'/manifest['program'],manifest['bundleSha'])
    if table is not None:
        match('Punttabel',table,base/manifest['tableName'],manifest['tableSha'])
    else:
        print('Geen tabelbestand vergeleken.')
    print('Opgegeven bestanden zijn bytegelijk. Alleen lokale bestanden vergeleken.')

def status():
    # A local GET observes only. Never print tickets, addresses or the site profile.
    conn=http.client.HTTPConnection('127.0.0.1',8787,timeout=5)
    try:
        conn.request('GET','/api/registers')
        res=conn.getresponse()
        require(res.status==200, f'Lokale HMI gaf HTTP {res.status}')
        s=json.loads(res.read(2_000_000))
    finally:
        conn.close()
    c=s.get('cell') or {}
    op=c.get('n9Operation') or {}
    print('HMI',s.get('hmiRelease','oude of onbekende versie'),'· kast',op.get('phase','geen lokale sessie'))
    print('Actueel volgens HMI · M31', (c.get('m31') or {}).get('connected'),
          '· Wieland', (c.get('wieland') or {}).get('connected'), '· FR5', s.get('connected'))
    for k in ('localConsole','valveSession','doorBound','productionBound','programControl','observation','station','processIssue'):
        if k in op: print(k,op[k])
    expected=s.get('expectedProgram')
    if expected:print('HMI-referentie ·',expected['name'],expected['sha'])
    src=op.get('stationInput') or {}
    print('Stationsbron', 'lokaal' if src.get('local') else 'extern of onbekend',
          '· gekoppeld',src.get('connected'),'·',src.get('issue') or '')
    w=c.get('wieland') or {}
    m=c.get('m31') or {}
    def bits(bank):
        return ''.join('1' if v is True else '0' if v is False else '?' for v in bank) if isinstance(bank,list) else 'onbekend'
    print('Wieland ·', ' '.join(k+'='+str(w.get(k)) for k in ('crc','eventCounter','s0Ok','fault',
          'activeLocked','passiveClosed','si','act','ei','access','unlockCommand','stopEcho','stopLatched','stopIdle')))
    print('M31 vanaf kanaal 1 · DI',bits(m.get('di')),'· DO',bits(m.get('doReadback')))
    ctrl=s.get('controller') or {}
    print('FR5 · RPC',ctrl.get('rpcConnected'),'· programmastatus',ctrl.get('programState'),
          '· naam klopt',ctrl.get('programMatches'),'· P001',(c.get('r37Origin') or {}).get('state'))
    print('Programmakoppeling', (ctrl.get('r37Session') or {}).get('phase'),
          '· deur',(s.get('operations') or {}).get('door') or 'geen actuele melding')
    if not op:
        print('Geen lokale kastbediening in deze status. Controleer de HMI-versie, de lokale configuratie en openstaande opdrachten.')
    elif op.get('phase')=='released' and op.get('valveSession') is False and not op.get('productionAir'):
        print('Vrijgave gezien zonder bevestigde onderhoudsstart in deze sessie.')
    panel=s.get('handoff') or {}
    stage={'next':'Volgende order','prepare':'Order voorbereiden','run':'Lua starten','permit':'Order vrijgeven'}.get(panel.get('step'))
    product=s.get('product') or {}
    if panel or s.get('operations'):
        print('Productie ·',stage or panel.get('issue') or ('Start productie' if (s.get('operations') or {}).get('ticket') else 'geen nieuwe keuze'))
        print('Aantal · order',panel.get('target'),'· echo',product.get('targetEcho'),'· bevestigd',product.get('confirmed'))
        print('Tellers actueel · HMI',product.get('hmiFresh'),'· Lua',product.get('luaFresh'))
    host=(s.get('controller') or {}).get('r37Host') or {}
    if host: print('FR5-koppeling',host.get('phase'),host.get('reason') or '')
    if host.get('elapsedMs') is not None: print('Q4 verstreken',int(host['elapsedMs']//1000),'s')
    print('HMI biedt aan ·', ', '.join(k for k,v in (c.get('permitted') or {}).items() if v is True) or 'geen kastopdracht')
    for item in (s.get('serviceAir') or {}).get('items',[]):
        print(item.get('label'), '·',item.get('feedback'), '·',item.get('reason') or ', '.join(
            a['label'] for a in item['actions'] if a.get('ticket')))
    print((s.get('operations') or {}).get('message',''),s.get('interruption',''))

def idle():
    require(system('-p','ActiveState','--value')=='inactive',
            'Dienst is nog actief. Stop hem zelf bij buiten bedrijf gestelde cel. Er is niets omgeschakeld.')
    require(not os.path.lexists(STORE/'n9-pending'), 'Eerdere installatie is nog niet afgerond.')
    for area in ('cabinet','valve'):
        p=STATE/f'n9-74600eeb-{area}.pending'
        require(not os.path.lexists(p), f'Openstaande transactie · {p}. Bewaar het logboek en controleer de laatste opdracht.')

def inspect_site():
    for path in (Path('/etc'),Path('/run'),Path('/opt'),LIVE):
        protected(path,True)
    protected(CONFIG)
    protected(SITE)
    require(SITE.stat().st_size<=2048,'Ongeldige grootte van het stationsprofiel.')
    env=environment(CONFIG.read_text())
    mac=env.get('M31_EXPECTED_MAC','').lower()
    if os.path.lexists(PIN):
        protected(PIN)
        mac=PIN.read_text().strip().lower()
    else:
        previous=LIVE/'hmi/n9-ei-test.mjs'
        if previous.exists():
            protected(previous)
            old=re.search(r'''const\s+mac\s*=\s*["']([\da-fA-F:]{17})["']''',previous.read_text())
            if old and old[1].lower()!='02:00:00:00:00:01':
                require(old[1].lower()==mac,'Eerdere vaste M31-identiteit en profiel verschillen.')
        print('Eerste update · de bestaande lokale M31-identiteit wordt apart vastgelegd bij installatie.')
    payload={'env':env,'policy':json.loads(SITE.read_text()),'pin':mac}
    version=subprocess.check_output([NODE,'-p','process.versions.node'],env=CLEAN,text=True)
    require(tuple(map(int,version.strip().split('.')[:2]))>=(20,3),'Node 20.3 of hoger vereist in /usr/bin/node.')
    subprocess.run([NODE,str(ROOT/'HMI/tools/check-install.mjs')],input=json.dumps(payload),
                   env=CLEAN,check=True,text=True,timeout=12)
    keys=('User','Group','WorkingDirectory','ExecStart','EnvironmentFiles')
    props=dict(s.split('=',1) for s in system(*(v for k in keys for v in ('-p',k))).splitlines() if '=' in s)
    require(props.get('User')=='fairino' and props.get('Group')=='fairino' and
            props.get('WorkingDirectory')==str(LIVE) and
            '/usr/bin/node tools/start-hmi.mjs --mode modbus' in props.get('ExecStart','') and
            str(CONFIG) in props.get('EnvironmentFiles',''), 'Bestaande systemd-unit wijkt af van R37.')
    gid=grp.getgrnam('fairino').gr_gid
    require(pwd.getpwnam('fairino').pw_uid>0 and gid>0,'Controleer dienstaccount fairino.')
    if os.path.lexists(SOCKET):
        s=SOCKET.lstat()
        require(stat.S_ISSOCK(s.st_mode) and s.st_uid==0 and s.st_gid==gid and
                stat.S_IMODE(s.st_mode)==0o660 and s.st_nlink==1, 'Afwijkende stationssocket.')
        print('Stationssocket aanwezig. Gebruik status om de gegevensstroom te controleren.')
    else:
        print('Lokale productie via het toezichtvenster. Alleen de aparte deurroute met uitgeschakelde voeding vereist de externe stationsbron.')
    for p in (STATE/'n9-74600eeb-cabinet.pending',STATE/'n9-74600eeb-valve.pending',STORE/'n9-pending'):
        if os.path.lexists(p):print('Openstaande registratie ·',p)
    return mac

def exchange(replacement):
    backup=STORE/datetime.datetime.now(datetime.timezone.utc).strftime('r37-%Y%m%dT%H%M%S%fZ')
    require(not os.path.lexists(backup),'Back-up bestaat al.')
    idle()
    LIVE.rename(backup)
    try:
        replacement.rename(LIVE)
    except BaseException:
        backup.rename(LIVE)
        raise
    print('Vorige installatie opgeslagen in',backup)
    print('Dienst blijft uit. Start zelf met sudo systemctl start fairino-hmi.service')
    print('Herstel bij gestopte dienst met sudo python3 -I minipc.py restore',backup.name)

def deploy(action, name):
    os.umask(0o022)
    protected(Path('/run'),True)
    protected(Path('/opt'),True)
    protected(LIVE,True)
    with os.fdopen(os.open(LOCK,os.O_WRONLY|os.O_CREAT|os.O_NOFOLLOW,0o600),'a') as lock:
        protected(LOCK)
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        idle()
        STORE.mkdir(mode=0o700,exist_ok=True)
        protected(STORE,True)
        if action=='restore':
            require(re.fullmatch(r'r37-[0-9]{8}T[0-9]{12}Z',name or ''),'Gebruik de exacte back-upnaam.')
            saved=STORE/name
            protected(saved,True)
            protected(saved/'tools/start-hmi.mjs')
            exchange(saved)
            return
        entries=package(ROOT)
        mac=inspect_site()
        dest=Path(tempfile.mkdtemp(prefix='.r37-',dir=LIVE.parent))
        try:
            stage(ROOT,entries,dest)
            subprocess.run([NODE,str(dest/'tools/check-install.mjs'),'--files'],env=CLEAN,check=True,timeout=12)
            if not os.path.lexists(PIN):
                with PIN.open('x') as out:
                    out.write(mac+'\n')
                    out.flush()
                    os.fsync(out.fileno())
            exchange(dest)
        finally:
            if dest.exists():shutil.rmtree(dest)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=['check','install','restore','status','compare'])
    parser.add_argument('file',nargs='?',help='Naam van de back-up of pad naar Lua-export')
    parser.add_argument('table',nargs='?',help='Optionele binaire export van de punttabel')
    args=parser.parse_args()
    if args.action=='compare':
        if not args.file: parser.error('compare vereist een pad naar de Lua-export.')
        compare(args.file,args.table)
        return
    if args.table or (args.file and args.action!='restore'):parser.error('Onverwacht argument.')
    if args.action=='status':
        status()
        return
    require(os.geteuid()==0,'Gebruik sudo python3 -I minipc.py '+args.action)
    if args.action=='check':
        print(len(package(ROOT)),'HMI-bestanden gecontroleerd.')
        inspect_site()
        print('Pakket en configuratie gecontroleerd. De werking van de cel is hiermee niet getest.')
    else:
        deploy(args.action,args.file)

if __name__=='__main__':
    try: main()
    except (OSError,ValueError,KeyError,subprocess.SubprocessError,http.client.HTTPException) as e:
        sys.exit('R37 · '+str(e))
