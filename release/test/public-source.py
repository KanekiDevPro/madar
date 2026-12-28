"""Exercise the publication guard with a disposable Git index. No remotes."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

class PublicationTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        scripts = self.root / "release/scripts"
        scripts.mkdir(parents=True)
        self.script = scripts / "source-zip.py"
        shutil.copyfile(Path(__file__).resolve().parents[1]/"scripts/source-zip.py", self.script)
        (scripts/"public-files.json").write_text(json.dumps(["README.md","release/package.json"]))
        (self.root/"release/package.json").write_text('{"version":"1.0.0"}')
        self.doc = self.root/"README.md"
        self.doc.write_text("public")
        self.git("init","-q","--template=")
        self.git("add","--","README.md","release/package.json")

    def git(self,*args):
        subprocess.run(["git","-c","core.autocrlf=false",*args],cwd=self.root,check=True)

    def check_index(self,expected):
        result = subprocess.run([sys.executable,self.script,"--check-index"],cwd=self.root,
                                capture_output=True,text=True)
        self.assertEqual(result.returncode==0,expected,result.stderr)
        self.assertFalse(list(self.root.glob("*.zip")))

    def test_reject_unreviewed_video(self):
        images=self.root/"docs/images"
        images.mkdir(parents=True)
        (images/"tour.mp4").write_bytes(b"unreviewed")
        (self.root/"release/scripts/public-files.json").write_text(json.dumps(
            ["README.md","docs/images/tour.mp4","release/package.json"]))
        self.git("add","docs/images/tour.mp4")
        self.check_index(False)

    def test_clean_index(self):
        self.check_index(True)

    def test_staged_bytes_differ(self):
        self.doc.write_text("not staged")
        self.check_index(False)

    def test_unlisted(self):
        (self.root/"local.txt").write_text("local")
        self.git("add","-f","local.txt")
        self.check_index(False)

    def test_missing(self):
        self.git("rm","--cached","README.md")
        self.check_index(False)

    def test_sensitive_value(self):
        self.doc.write_text("github_"+"pat_"+"x"*48)
        self.git("add","README.md")
        self.check_index(False)

if __name__=="__main__":
    unittest.main()
