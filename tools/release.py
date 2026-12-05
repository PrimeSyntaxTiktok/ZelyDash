"""Publie une release GitHub (installateur + latest.yml + blockmap) pour la version de package.json.
Utilise l'identifiant GitHub déjà enregistré par Git (Git Credential Manager) ; le jeton n'est jamais affiché."""
import json, os, subprocess, sys, urllib.parse, urllib.request, urllib.error

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OWNER, REPO = 'PrimeSyntaxTiktok', 'ZelyDash'

def token():
    if os.environ.get('GH_TOKEN'):
        return os.environ['GH_TOKEN']
    out = subprocess.run(['git', 'credential', 'fill'], input='protocol=https\nhost=github.com\n\n', capture_output=True, text=True, check=True).stdout
    for line in out.splitlines():
        if line.startswith('password='):
            return line[len('password='):]
    sys.exit('Aucun identifiant GitHub enregistré')

TOK = token()

def api(method, url, data=None, ctype='application/json'):
    body = json.dumps(data).encode() if isinstance(data, (dict, list)) else data
    req = urllib.request.Request(url, data=body, method=method, headers={
        'Authorization': f'Bearer {TOK}', 'Accept': 'application/vnd.github+json', 'User-Agent': 'ZelyDash-release',
        'Content-Type': ctype, 'X-GitHub-Api-Version': '2022-11-28'})
    try:
        with urllib.request.urlopen(req, timeout=1800) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        if e.code == 404 and method == 'GET':
            return None
        sys.exit(f'GitHub {e.code} : {e.read().decode(errors="replace")[:400]}')

version = json.load(open(os.path.join(ROOT, 'package.json'), encoding='utf-8'))['version']
tag = f'v{version}'
notes_file = os.path.join(ROOT, 'release-notes', f'{tag}.md')
notes = open(notes_file, encoding='utf-8').read() if os.path.exists(notes_file) else f'ZelyDash {version}'
dist = os.path.join(ROOT, 'dist')
exe = f'ZelyDash-Setup-{version}.exe'
files = [exe, exe + '.blockmap', 'latest.yml']
for f in files:
    if not os.path.exists(os.path.join(dist, f)):
        sys.exit(f'Fichier manquant : dist/{f} (lancer npm run dist)')

base = f'https://api.github.com/repos/{OWNER}/{REPO}'
rel = api('GET', f'{base}/releases/tags/{tag}')
if rel is None:
    rel = api('POST', f'{base}/releases', {'tag_name': tag, 'target_commitish': 'main', 'name': f'ZelyDash {version}', 'body': notes, 'draft': False, 'prerelease': False})
    print('release créée :', rel['html_url'])
else:
    api('PATCH', f'{base}/releases/{rel["id"]}', {'body': notes, 'name': f'ZelyDash {version}'})
    print('release existante mise à jour :', rel['html_url'])

existing = {a['name']: a['id'] for a in rel.get('assets', [])}
upload = rel['upload_url'].split('{')[0]
for f in files:
    name = f.replace(' ', '.')
    if name in existing:
        api('DELETE', f'{base}/releases/assets/{existing[name]}')
    data = open(os.path.join(dist, f), 'rb').read()
    a = api('POST', f'{upload}?name={urllib.parse.quote(name)}', data, 'application/octet-stream')
    print(f'  envoyé {name} ({len(data) / 1e6:.1f} Mo)')
print('OK', rel['html_url'])
