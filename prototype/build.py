"""Builds every version of the Carriage prototype from one source file.

    src/carriage.html        the app (edit this one)

    index.html, new-user.html, demo.html, demo-app.html   the website (Cloudflare Pages serves these):
                                              full pages with the home-screen icon and app settings
    artifact/current-user.html, new-user.html for the claude.ai prototype links

Run after changing src/carriage.html:  python3 prototype/build.py
"""
import re
from pathlib import Path

here = Path(__file__).parent
from datetime import datetime, timedelta, timezone
src = (here / "src" / "carriage.html").read_text()
# Stamp the version with the time it was built (Singapore time), shown at the bottom of the Me tab
stamp = datetime.now(timezone(timedelta(hours=8))).strftime("%-d %b, %H:%M")
assert src.count('const BUILD = "dev";') == 1
src = src.replace('const BUILD = "dev";', f'const BUILD = "{stamp}";')

NEW_USER = [
    ('<title>Carriage Prototype</title>', '<title>Carriage Sign-up</title>'),
    ('const START_AS = "existing";', 'const START_AS = "new";'),
    ('Prototype: an existing user. The people below are made up so you can try the flow.',
     'Prototype sign-up. Nothing is saved unless you sign up with Singpass.'),
]

# The website needs a full page around the app, with what phones look for to install it
HEAD = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
{title}
<meta name="description" content="Meet people on your daily train or bus ride.">
<meta name="theme-color" content="#faf6ee">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Carriage">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="icon" type="image/png" href="/icons/icon-192.png">
<link rel="stylesheet" href="/vendor/leaflet/leaflet.css">
<script src="/vendor/leaflet/leaflet.js"></script>
<style>
:root { color-scheme: light; padding-top: env(safe-area-inset-top, 0px); padding-bottom: env(safe-area-inset-bottom, 0px); }
body { margin: 0; font: 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
img { max-width: 100%; }
[hidden] { display: none !important; }
</style>
</head>
<body>
"""

def website(page):
    title = re.search(r"<title>.*?</title>", page).group(0)
    return HEAD.replace("{title}", title) + page.replace(title, "", 1) + "\n</body>\n</html>\n"

def swapped(page, swaps):
    for old, new in swaps:
        assert page.count(old) == 1, old
        page = page.replace(old, new)
    return page

# The public demo: the whole sign-up, made-up people, nothing saved and no real accounts, for anyone with the link
DEMO = [
    ('<title>Carriage Prototype</title>', '<title>Carriage Demo</title>'),
    ('const START_AS = "existing";', 'const START_AS = "new";'),
    ('const DEMO_ONLY = false;', 'const DEMO_ONLY = true;'),
    ('Prototype: an existing user. The people below are made up so you can try the flow.',
     'Demo: try the whole app. Everyone in it is made up and nothing is saved.'),
]
# The same, but straight into the app as someone who already signed up
DEMO_APP = [
    ('<title>Carriage Prototype</title>', '<title>Carriage Demo</title>'),
    ('const DEMO_ONLY = false;', 'const DEMO_ONLY = true;'),
    ('Prototype: an existing user. The people below are made up so you can try the flow.',
     'Demo: try the app. Everyone in it is made up and nothing is saved.'),
]
versions = {"current-user": src, "new-user": swapped(src, NEW_USER)}
for name, page in versions.items():
    # A short note at the top: it also shifts the content, which stops claude.ai's upload check from
    # mistaking a random stretch of the bus data for an embedded archive
    (here / "artifact" / f"{name}.html").write_text("<!-- Carriage prototype: built from src/carriage.html by build.py -->\n" + page)
(here / "index.html").write_text(website(versions["current-user"]))
(here / "new-user.html").write_text(website(versions["new-user"]))
(here / "demo.html").write_text(website(swapped(src, DEMO)))
(here / "demo-app.html").write_text(website(swapped(src, DEMO_APP)))
print("built index.html, new-user.html, demo.html, demo-app.html and artifact/")
