"""Builds the Firefox Add-ons (AMO) texts and GUIA-PUBLICACAO.html.

Run from chrome-extension/: python3 -I store-listing/firefox-amo/make_guide.py
Texts come from ../chrome-web-store (descriptions and taglines), with the
Firefox opt-out sentence added to the privacy paragraph.
"""
import html, json, os, re

HERE = os.path.dirname(os.path.abspath(__file__))
CWS = os.path.join(HERE, '..', 'chrome-web-store')
VERSION = '1.3.1'
ZIP = f'Environment Marker-{VERSION}-firefox.zip'
SRC = f'Environment Marker-{VERSION}-firefox-source.zip'
DL = '/tmp/em-1.3.1-verify.2ljf/dl'

# folder, AMO locale in the language menu, name in Portuguese
LANGS = [
    ('en', 'English (US) · en-US', 'Inglês (idioma padrão)'),
    ('pt_BR', 'Português (do Brasil) · pt-BR', 'Português (Brasil)'),
    ('es', 'Español (de España) · es-ES', 'Espanhol'),
    ('fr', 'Français · fr', 'Francês'),
    ('de', 'Deutsch · de', 'Alemão'),
    ('it', 'Italiano · it', 'Italiano'),
    ('ja', '日本語 · ja', 'Japonês'),
    ('ko', '한국어 · ko', 'Coreano'),
    ('ru', 'Русский · ru', 'Russo'),
    ('vi', 'Tiếng Việt · vi', 'Vietnamita'),
    ('zh_CN', '中文 (简体) · zh-CN', 'Chinês (China)'),
]

OPT_OUT = {
    'en': 'In Firefox you can turn off the Firebase notices in the Options page or in the add-on permissions.',
    'pt_BR': 'No Firefox, você pode desligar os avisos do Firebase na página de Opções ou nas permissões da extensão.',
    'es': 'En Firefox puedes desactivar los avisos de Firebase en la página de Opciones o en los permisos del complemento.',
    'fr': 'Dans Firefox, vous pouvez désactiver les avis Firebase dans la page Options ou dans les permissions du module.',
    'de': 'In Firefox können Sie die Firebase-Hinweise auf der Optionsseite oder in den Berechtigungen des Add-ons ausschalten.',
    'it': 'In Firefox puoi disattivare gli avvisi di Firebase nella pagina Opzioni o nei permessi del componente aggiuntivo.',
    'ja': 'Firefox では、オプションページまたはアドオンの権限で Firebase のお知らせをオフにできます。',
    'ko': 'Firefox에서는 옵션 페이지나 부가 기능 권한에서 Firebase 알림을 끌 수 있습니다.',
    'ru': 'В Firefox уведомления Firebase можно отключить на странице настроек или в разрешениях дополнения.',
    'vi': 'Trên Firefox, bạn có thể tắt thông báo Firebase trong trang Tùy chọn hoặc trong quyền của tiện ích.',
    'zh_CN': '在 Firefox 中，你可以在选项页面或附加组件权限中关闭 Firebase 通知。',
}

REVIEWER = f"""Version {VERSION}. Thank you for reviewing.

BUILD FROM SOURCE
Node.js 26 and npm. In the attached source package run: npm ci && npm run package:firefox
The add-on zip is written to package/. Scripts in app/ are minified with terser. Third-party libraries are copied unmodified from node_modules: Firebase JS SDK (Installations and Remote Config) and textFit.

HOW TO TEST
Open any site, click the toolbar icon, enter a name, pick a color and click Save. A ribbon with that name appears on the page. More options (frames, regex rules, import/export) are on the Options page. No account is needed.

PERMISSIONS
<all_urls>: the content script compares the address of the current page with the user's rules inside the browser and draws the label. Users choose which sites get a label, so it must be able to run on any site. Page addresses and content are never sent anywhere.
storage: rules and preferences. alarms: periodic refresh of a hosted rules file the user entered, and of remote notices.

DATA COLLECTION
Firebase Remote Config returns data only (short notices and a feature flag), never code. It is declared as optional technicalAndInteraction data in data_collection_permissions and can be turned off in about:addons or on the Options page ("Notices and new features"). Turning it off stops the requests and deletes the Firebase data stored by the add-on.

OPTIONAL TEAM SERVICE
The add-on can connect to an optional paid team service (app.environmentmarker.io). The offer stays hidden until the launch on 13 December 2026. Everything else works without it.

Privacy notice: https://github.com/geovanneb/envmarker/blob/master/PRIVACY.md"""

RELEASE_NOTES = """• Regular expressions can match the full URL, and the most specific rule wins
• Labels follow navigation in single-page apps
• Faster with large rule lists
• New option to turn off the Firebase notices in Firefox"""


def firefox_text(code, phase):
    text = open(os.path.join(CWS, code, f'description-{phase}.txt'), encoding='utf-8').read().strip()
    lines = text.split('\n')
    idx = [i for i, l in enumerate(lines) if 'PRIVACY.md' in l]
    assert len(idx) == 1, (code, phase)
    lines.insert(idx[0] + 1, OPT_OUT[code])
    return '\n'.join(lines)


def plain_privacy():
    t = open(os.path.join(HERE, 'privacy-policy.txt'), encoding='utf-8').read()
    t = re.sub(r'^# (.+)$', lambda m: m.group(1).upper(), t, flags=re.M)
    t = re.sub(r'\[([^\]]+)\]\(([^)]+)\)', r'\1: \2', t)
    return t.replace('**', '').strip()


tag = json.load(open(os.path.join(CWS, 'texts.json'), encoding='utf-8'))
texts = {'reviewer': REVIEWER, 'notes': RELEASE_NOTES, 'privacy': plain_privacy(),
         'homepage': 'https://environmentmarker.io', 'support-site': 'https://github.com/geovanneb/envmarker/issues',
         'support-email': 'contact@environmentmarker.io'}
for code, _, _ in LANGS:
    folder = os.path.join(HERE, code)
    os.makedirs(folder, exist_ok=True)
    summary = f"{tag[code]['tagline']} {tag[code]['taglineSub']}"
    assert len(summary) <= 250, code
    for phase in ('now', '13-12-teams'):
        body = firefox_text(code, phase)
        open(os.path.join(folder, f'description-{phase}.txt'), 'w', encoding='utf-8').write(body + '\n')
        texts[f'{code}:{phase}'] = body
    open(os.path.join(folder, 'summary.txt'), 'w', encoding='utf-8').write(summary + '\n')
    texts[f'{code}:summary'] = summary
for k in ('reviewer', 'notes'):
    open(os.path.join(HERE, f'{k}.txt'), 'w', encoding='utf-8').write(texts[k] + '\n')
open(os.path.join(HERE, 'privacy-policy-plain.txt'), 'w', encoding='utf-8').write(texts['privacy'] + '\n')


def copy(key, label='Copiar'):
    return f'<button class="copy" data-key="{key}">{label}</button>'


def check(key, label):
    return f'<label class="check"><input type="checkbox" data-done="{key}"> {label}</label>'


def thumbs(files):
    return ''.join(f'<figure><a href="{f}" target="_blank"><img src="{f}" alt=""></a><figcaption>{html.escape(os.path.basename(f))}</figcaption></figure>' for f in files)


SHOTS = [f'../chrome-web-store/en/screenshots/0{i}.png' for i in range(1, 5)]
SHOT5 = '../chrome-web-store/en/screenshots/05-teams-only-on-13-12.png'

lang_rows, launch_rows = [], []
for code, amo, pt in LANGS:
    lang_rows.append(f'''
    <details class="lang">
      <summary>{check(f'now-{code}', '')}<b>{pt}</b> <span class="muted">no menu de idioma: <code>{html.escape(amo)}</code></span></summary>
      <ol>
        <li>No menu de idioma do topo do formulário, escolha <code>{html.escape(amo)}</code>.</li>
        <li><b>Summary</b>: apague e cole. {copy(f'{code}:summary', 'Copiar resumo')}
          <pre class="preview">{html.escape(texts[f'{code}:summary'])}</pre></li>
        <li><b>Description</b>: apague e cole. {copy(f'{code}:now', 'Copiar descrição (agora)')}
          <pre class="preview">{html.escape(texts[f'{code}:now'][:380])}…</pre></li>
        <li>Clique em <b>Save Changes</b> antes de trocar de idioma.</li>
      </ol>
    </details>''')
    launch_rows.append(f'''
    <details class="lang">
      <summary>{check(f'launch-{code}', '')}<b>{pt}</b> <span class="muted"><code>{html.escape(amo)}</code></span></summary>
      <ol>
        <li><b>Description</b>: apague e cole a versão com Teams. {copy(f'{code}:13-12-teams', 'Copiar descrição (13/12)')}</li>
        <li><b>Save Changes</b>.</li>
      </ol>
    </details>''')

page = f'''<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>Guia: Firefox Add-ons (AMO), Environment Marker {VERSION}</title>
<style>
  :root{{--navy:#26324f;--muted:#5f6b85;--red:#d63a39;--line:#e2e6ef;--soft:#f6f7fb;--ok:#1f7a3d}}
  *{{box-sizing:border-box}}
  body{{margin:0;background:var(--soft);color:var(--navy);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}}
  main{{max-width:980px;margin:0 auto;padding:32px 24px 80px}}
  h1{{font-size:28px;margin:0 0 6px}} h2{{font-size:21px;margin:40px 0 10px;padding-top:12px;border-top:4px solid var(--red);display:inline-block}}
  h3{{font-size:17px;margin:26px 0 8px}}
  .muted{{color:var(--muted);font-weight:400;font-size:13.5px}}
  .card{{background:#fff;border:1px solid var(--line);border-radius:12px;padding:18px 20px;margin:14px 0}}
  .dont{{border-left:5px solid var(--red)}} .note{{border-left:5px solid #3b5bdb}} .ok{{border-left:5px solid var(--ok)}}
  code{{background:#eef1f7;border-radius:5px;padding:1px 6px;font-size:13px}}
  table{{width:100%;border-collapse:collapse;font-size:14px}} th,td{{text-align:left;vertical-align:top;padding:9px 10px;border-bottom:1px solid var(--line)}}
  th{{width:30%;color:var(--muted);font-weight:600}}
  .copy{{font:600 12.5px inherit;border:1px solid #24358f;color:#24358f;background:#fff;border-radius:7px;padding:3px 10px;cursor:pointer;margin-left:6px}}
  .copy.done{{background:var(--ok);border-color:var(--ok);color:#fff}}
  details.lang{{background:#fff;border:1px solid var(--line);border-radius:10px;margin:8px 0;padding:10px 14px}}
  summary{{cursor:pointer;font-size:15.5px}} .check{{margin-right:6px}}
  .thumbs{{display:flex;flex-wrap:wrap;gap:10px;margin:8px 0}}
  figure{{margin:0;width:210px}} figure img{{width:210px;border:1px solid var(--line);border-radius:6px;display:block}}
  figcaption{{font-size:12px;color:var(--muted);word-break:break-all}}
  pre.preview{{white-space:pre-wrap;background:var(--soft);border-radius:8px;padding:10px;font-size:12.5px;color:var(--muted);max-height:150px;overflow:auto}}
  ol li{{margin:6px 0}}
  .progress{{position:sticky;top:0;background:var(--soft);padding:10px 0;z-index:2;font-size:14px;border-bottom:1px solid var(--line)}}
</style></head><body><main>
<p><strong>Arquivo histórico.</strong> Para a 1.4.0 use o <a href="../1.4.0/README.md">guia novo e os materiais por idioma</a>.</p>
<div class="progress" id="progress"></div>
<h1>Firefox Add-ons (AMO): publicar a {VERSION}</h1>
<p class="muted">Add-on <code>environment-marker-extension</code> · Developer Hub › My Add-ons › Environment Marker. Hoje no ar: 1.2.1. Os quadradinhos marcados ficam salvos neste navegador.</p>

<div class="card note">
  <b>Diferenças em relação à Chrome Web Store</b>
  <ul>
    <li><b>Não existe publicação adiada.</b> A versão entra no ar assim que passa na revisão automática, às vezes em minutos. Isso é seguro, porque a flag de times está desligada.</li>
    <li><b>A AMO pede o código-fonte,</b> porque os scripts são minificados. Você envia o ZIP <code>firefox-source</code> junto.</li>
    <li><b>Versão e página são separadas.</b> Primeiro você envia a versão (Parte A) e depois edita a página da extensão (Parte B). Editar a página não precisa de nova versão.</li>
    <li><b>Capturas não têm idioma.</b> São as mesmas para todos. Não existem tiles promocionais.</li>
    <li>O selo "Editors' Choice" (que substituiu o "Featured") e o número de usuários são do Chrome. Não use na AMO.</li>
  </ul>
</div>

<div class="card dont">
  <b>Não faça</b>
  <ul>
    <li>Não envie o ZIP do Chrome, do Edge nem o <code>firefox-dev</code>. O pacote é só o <code>{ZIP}</code> do release v{VERSION}.</li>
    <li>Não envie o <code>{SRC}</code> no campo do pacote. Ele vai só na pergunta do código-fonte.</li>
    <li>Não troque a forma de distribuição (<b>On this site</b>) nem a licença (MIT).</li>
    <li>Não marque Android, a não ser que você queira dar suporte. A 1.2.1 é só para Firefox desktop.</li>
    <li>Não use a descrição de 13/12 nem a captura 05 antes do corte.</li>
    <li>Não apague a versão 1.2.1 nem desative o add-on.</li>
  </ul>
</div>

<h2>Parte A: nova versão</h2>

<h3>{check('pre', 'Passo 0. Antes de começar')}</h3>
<div class="card"><ul>
  <li>Você testou o <code>{ZIP}</code> no Firefox: o rótulo funciona, e o checkbox "Avisos e novidades" nas Opções marca e desmarca.</li>
  <li>Os dois arquivos estão em <code>{DL}/</code> (baixados do release e verificados).</li>
</ul></div>

<h3>{check('upload', 'Passo 1. Upload New Version')}</h3>
<div class="card"><ol>
  <li>No Developer Hub, abra o Environment Marker e clique em <b>Upload New Version</b>.</li>
  <li>Escolha <code>{ZIP}</code>.</li>
  <li><b>Compatible platforms</b>: só <b>Firefox</b> (desktop).</li>
  <li>Espere a validação. <b>Avisos</b> amarelos (por exemplo, sobre <code>innerHTML</code> ou código minificado) são normais e não bloqueiam. Se aparecer um <b>erro</b> vermelho, pare e me mande o print.</li>
  <li>Confira que a versão mostrada é <b>{VERSION}</b> e clique em <b>Continue</b>.</li>
</ol></div>

<h3>{check('source', 'Passo 2. Código-fonte')}</h3>
<div class="card"><ol>
  <li>Em "Do you need to submit source code?", escolha <b>Yes</b>.</li>
  <li>Envie <code>{SRC}</code>.</li>
  <li><b>Continue</b>.</li>
</ol></div>

<h3>{check('describe', 'Passo 3. Describe version')}</h3>
<div class="card"><table>
  <tr><th>Release notes</th><td><pre class="preview">{html.escape(RELEASE_NOTES)}</pre>{copy('notes')}<br><span class="muted">Basta em inglês.</span></td></tr>
  <tr><th>License</th><td>Mantenha <b>MIT</b>.</td></tr>
  <tr><th>This add-on has a Privacy Policy</th><td>Mantenha marcado. O texto é atualizado na Parte B.</td></tr>
  <tr><th>Notes to Reviewer</th><td><pre class="preview">{html.escape(REVIEWER[:420])}…</pre>{copy('reviewer', 'Copiar notas para o revisor')}</td></tr>
</table>
<p>Clique em <b>Submit Version</b>.</p></div>

<h3>{check('live', 'Passo 4. Depois do envio')}</h3>
<div class="card ok"><ol>
  <li>A versão aparece em <b>Manage Status &amp; Versions</b> como "Awaiting Review" e depois "Approved". Normalmente leva de minutos a algumas horas.</li>
  <li>A Mozilla pode fazer uma revisão manual depois, às vezes dias mais tarde. Se pedirem algo, chega por e-mail: me mande a mensagem.</li>
  <li>Quando aprovar, confira a página pública: versão {VERSION}.</li>
</ol></div>

<h2>Parte B: página da extensão</h2>
<p>Abra <b>Edit Product Page</b>. Pode fazer enquanto a versão está em revisão.</p>

<h3>{check('basic', 'Passo 5. Describe Add-on: campos gerais (só no inglês)')}</h3>
<div class="card"><table>
  <tr><th>Name</th><td>Mantenha <b>Environment Marker</b>.</td></tr>
  <tr><th>Add-on URL</th><td>Mantenha <code>environment-marker-extension</code>. Mudar quebra os links existentes.</td></tr>
  <tr><th>Categories</th><td>Mantenha: <b>Web Development</b>, <b>Appearance</b>, <b>Tabs</b>.</td></tr>
  <tr><th>Tags</th><td>Mantenha <b>security</b>. Se quiser, adicione <b>developer tools</b> (só vale tag da lista da AMO).</td></tr>
</table>
<p><b>Save Changes</b>.</p></div>

<h3>Passo 6. Resumo e descrição, um idioma por vez</h3>
<div class="card note"><p>O resumo tem limite de 250 caracteres, e todos os textos abaixo cabem. A descrição é a mesma da Chrome Web Store, com uma frase a mais sobre como desligar os avisos do Firebase no Firefox.</p></div>
{''.join(lang_rows)}

<h3>{check('media', 'Passo 7. Media: capturas de tela')}</h3>
<div class="card"><ol>
  <li>Em <b>Screenshots</b>, apague as 3 antigas.</li>
  <li>Envie estas 4, nesta ordem (as em inglês, porque valem para todos os idiomas):
    <div class="thumbs">{thumbs(SHOTS)}</div></li>
  <li>Mantenha o ícone atual. <b>Save Changes</b>.</li>
</ol></div>

<h3>{check('details', 'Passo 8. Additional Details e suporte')}</h3>
<div class="card"><table>
  <tr><th>Homepage</th><td><code>{texts['homepage']}</code> {copy('homepage')}</td></tr>
  <tr><th>Support website</th><td><code>{texts['support-site']}</code> {copy('support-site')}<br><span class="muted">Hoje aponta para a página inicial do site, que não tem ajuda até 13/12.</span></td></tr>
  <tr><th>Support email</th><td><code>{texts['support-email']}</code> {copy('support-email')}<br><span class="muted">Hoje está o seu Gmail pessoal, que aparece na página pública. Troque se quiser usar o e-mail do produto, o mesmo da política de privacidade.</span></td></tr>
  <tr><th>Default locale</th><td>Mantenha <b>English (US)</b>.</td></tr>
</table>
<p><b>Save Changes</b>.</p></div>

<h3>{check('privacy', 'Passo 9. Privacy Policy')}</h3>
<div class="card"><ol>
  <li>Em <b>Manage Privacy Policy</b> (ou no campo Privacy Policy da página), apague o texto antigo.</li>
  <li>Cole o aviso de privacidade atual, em texto simples. {copy('privacy', 'Copiar política de privacidade')}
    <pre class="preview">{html.escape(texts['privacy'][:500])}…</pre></li>
  <li><b>Save Changes</b>.</li>
</ol></div>

<h2>Parte C: 13/12, depois do corte</h2>
<div class="card note"><p>Só depois de ligar <code>team_launch_enabled=true</code> e com o app e o site novos no ar. Na AMO, editar a página entra no ar na hora, sem revisão prévia, então faça no próprio dia 13.</p></div>
{''.join(launch_rows)}
<h3>{check('shot5', 'Captura 05')}</h3>
<div class="card"><p>Em Media, envie a quinta captura, que fica por último.</p><div class="thumbs">{thumbs([SHOT5])}</div>
<p>Se quiser, troque o Support website para <code>https://environmentmarker.io/help</code>, que passa a existir.</p></div>

<textarea id="buffer" style="position:absolute;left:-9999px"></textarea>
<script>
const TEXTS = {json.dumps(texts, ensure_ascii=False)};
async function copyText(text) {{
  try {{ await navigator.clipboard.writeText(text); return true; }} catch (e) {{
    const b = document.getElementById('buffer'); b.value = text; b.select();
    return document.execCommand('copy');
  }}
}}
document.querySelectorAll('.copy').forEach((btn) => btn.addEventListener('click', async (e) => {{
  e.preventDefault(); e.stopPropagation();
  if (await copyText(TEXTS[btn.dataset.key])) {{
    const label = btn.textContent; btn.textContent = 'Copiado'; btn.classList.add('done');
    setTimeout(() => {{ btn.textContent = label; btn.classList.remove('done'); }}, 1800);
  }}
}}));
const KEY = 'em-amo-guide-{VERSION}';
const saved = JSON.parse(localStorage.getItem(KEY) || '{{}}');
const boxes = [...document.querySelectorAll('[data-done]')];
function progress() {{
  const done = boxes.filter((b) => b.checked).length;
  document.getElementById('progress').textContent = `Progresso: ${{done}} de ${{boxes.length}} etapas marcadas`;
}}
boxes.forEach((b) => {{
  b.checked = !!saved[b.dataset.done];
  b.addEventListener('click', (e) => e.stopPropagation());
  b.addEventListener('change', () => {{ saved[b.dataset.done] = b.checked; localStorage.setItem(KEY, JSON.stringify(saved)); progress(); }});
}});
progress();
</script>
</main></body></html>'''
open(os.path.join(HERE, 'GUIA-PUBLICACAO.html'), 'w', encoding='utf-8').write(page)
print('ok', len(page))
