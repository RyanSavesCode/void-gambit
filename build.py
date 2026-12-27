"""Inline CSS/JS into a single self-contained dist/void-gambit.html."""
import pathlib, re
root = pathlib.Path(__file__).parent
html = (root / 'index.html').read_text()
html = html.replace('<link rel="stylesheet" href="src/style.css?v=2">', '<style>\n' + (root / 'src/style.css').read_text() + '</style>')
html = re.sub(r'<script src="(src/[^"?]+)(?:\?v=\d+)?"></script>', lambda m: '<script>\n' + (root / m.group(1)).read_text() + '</script>', html)
(root / 'dist').mkdir(exist_ok=True)
(root / 'dist/void-gambit.html').write_text(html)
print('wrote dist/void-gambit.html', len(html), 'bytes')
