"""Filesystem tests only. Never invoke systemd or modify a real installation."""
import importlib.util
import os
from pathlib import Path
import tempfile
import sqlite3
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('install',Path(__file__).resolve().parents[1]/'minipc.py')
install = importlib.util.module_from_spec(spec)
spec.loader.exec_module(install)

class Install(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home=Path(temp.name)
        for key in ['LIVE','STORE','STATE','PIN','LOCK','SITE','CONFIG']:
            ctx=patch.object(install,key,home/key)
            ctx.start()
            self.addCleanup(ctx.stop)
        for path in [install.STORE,install.LIVE,install.STATE]:
            path.mkdir()
        (install.LIVE/'old').write_text('test')
        install.CONFIG.write_text('leave')
        install.SITE.write_text('local')
        install.PIN.write_text('site')
        (install.STATE/'archive').write_text('record')
        self.stage=home/'staged'
        self.stage.mkdir()
        ctx=patch.object(install,'system',return_value='inactive')
        self.system=ctx.start()
        self.addCleanup(ctx.stop)

    def test_build_and_restore(self):
        install.stage(install.ROOT,install.package(install.ROOT),self.stage)
        install.exchange(self.stage)
        self.assertEqual((install.LIVE/'.n9-diagnostics-only').read_text(),'74600eeb\n')
        self.assertTrue(os.access(install.LIVE/'hmi/n9-ei-local.sh',os.X_OK))
        self.assertFalse((install.LIVE/'controles').exists())
        self.assertTrue((install.LIVE/'hmi/r37-host/dist/R37_AUTO.lua').is_file())
        saved,=install.STORE.iterdir()
        self.assertRegex(saved.name,r'^r37-[0-9]{8}T[0-9]{12}Z$')
        install.exchange(saved)
        self.assertEqual((install.LIVE/'old').read_text(),'test')
        self.assertEqual((install.STATE/'archive').read_text(),'record')
        self.assertEqual(install.SITE.read_text(),'local')
        self.assertEqual(install.CONFIG.read_text(),'leave')
        self.assertEqual(install.PIN.read_text(),'site')

    def test_rollback_on_failure(self):
        with self.assertRaises(FileNotFoundError):install.exchange(self.stage/'absent')
        self.assertEqual((install.LIVE/'old').read_text(),'test')

    def test_active(self):
        self.system.return_value='active'
        with self.assertRaises(ValueError):install.exchange(self.stage)
        self.assertTrue((install.LIVE/'old').exists())

    def test_pending(self):
        for p in (install.STATE/'n9-74600eeb-valve.pending',install.STATE/'n9-74600eeb-cabinet.pending',install.STORE/'n9-pending'):
            p.write_text('preserve')
            with self.assertRaises(ValueError):install.exchange(self.stage)
            self.assertEqual(p.read_text(),'preserve')
            p.unlink()

    def test_compare_local_exports(self):
        base=install.ROOT/'HMI/hmi/r37-host'
        lua=self.stage/'export.lua'
        db=self.stage/'points.db'
        lua.write_bytes((base/'dist/R37_AUTO.lua').read_bytes())
        db.write_bytes((base/'point_table_R37_ALL_VM.db').read_bytes())
        install.compare(lua,db)
        db.write_bytes(b'wrong')
        with self.assertRaisesRegex(ValueError,'Punttabel verschilt'):install.compare(lua,db)
        lua.write_bytes(b'wrong')
        with self.assertRaisesRegex(ValueError,'Lua verschilt'):install.compare(lua)

    def test_extra_point_does_not_hide_changes(self):
        base=install.ROOT/'HMI/hmi/r37-host'
        ref=base/'point_table_R37_ALL_VM.db'
        copy=self.stage/'export.db'
        copy.write_bytes(ref.read_bytes())
        db=sqlite3.connect(copy)
        self.addCleanup(db.close)
        db.execute("INSERT INTO points(name) VALUES ('extra')")
        db.commit()
        self.assertEqual(install.points_difference(ref,copy),([],{},1))
        with self.assertRaisesRegex(ValueError,'Punttabel verschilt'):
            install.compare(base/'dist/R37_AUTO.lua',copy)
        db.execute("DELETE FROM points WHERE name='R37P001'")
        db.execute("UPDATE points SET j1='changed' WHERE name='R37P002'")
        db.commit()
        self.assertEqual(install.points_difference(ref,copy),(['R37P001'],{'R37P002':['j1']},1))

    def test_status_read_only(self):
        import io,json
        from contextlib import redirect_stdout
        from unittest.mock import MagicMock
        snapshot={'cell':{'wieland':{'activeLocked':True,'si':False},'m31':{'di':[True,False,None]},
                  'n9Operation':{'stationInput':{'local':True,'ticket':'geheim'},'phase':'held'}},
                  'handoff':{'step':'next','ticket':'geheim'},'operations':{'door':'Deurcontrole'},
                  'controller':{'programState':1,'programMatches':True,'r37Session':{'phase':'bound'}}}
        wire=MagicMock()
        response=wire.getresponse.return_value
        response.status=200
        response.read.return_value=json.dumps(snapshot).encode()
        out=io.StringIO()
        with patch.object(install.http.client,'HTTPConnection',return_value=wire),redirect_stdout(out):
            install.status()
        wire.request.assert_called_once_with('GET','/api/registers')
        for message in ('Deurcontrole','10?','Volgende order','activeLocked=True','bound'):
            self.assertIn(message,out.getvalue())
        self.assertNotIn('geheim',out.getvalue())

    def test_parser(self):
        self.assertEqual(install.environment('FAIRINO_PROGRAM_NAME="R37_AUTO.lua"\n# skip\nM31_REMOTE_IO_PORT=502'),
                         {'FAIRINO_PROGRAM_NAME':'R37_AUTO.lua','M31_REMOTE_IO_PORT':'502'})
        with self.assertRaises(ValueError):install.environment('PORT=8787\nPORT=8799')

if __name__=='__main__':unittest.main()
