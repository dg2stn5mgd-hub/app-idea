# Singpass User Journey (for the production app)

Singpass asks for this when you create the **production** app: their "Myinfo user journey template [Updated Sept 2026]", filled in, uploaded as a **PDF**.

- **`Carriage user journey.pdf`: what to upload** (7 pages). First sent 12 Dec 2026. Singpass sent it back on 15 Dec: the full Principal Name must be shown as-is in its own read-only field (their Data Display Guidelines). Fixed 18 Dec: the About you step now has a read-only "Full name (from Singpass)" field and a read-only "Date of birth (from Singpass)" field; the PDF was remade.
- Step 3 is a real screenshot of Singpass's **consent page** in staging (`shots/3-consent.jpg`), taken by the user on their iPad: Claude can't open Singpass's login pages from its cloud computer.

To make it again (after the sign-up screens change):
1. Retake the app screenshots (below). Keep `shots/3-consent.jpg` unless the consent page changes.
2. `python3 -I fill.py stage1.pptx "Carriage user journey.pptx"` (`stage1.pptx` is Singpass's template with its instruction and example slides removed).
3. Make the PDF with LibreOffice (the pptx skill's `scripts/office/soffice.py --headless --convert-to pdf`). Install the Poppins font first (Singpass's template font; e.g. the TTFs in the npm package `@expo-google-fonts/poppins`, copied to `~/.fonts`, then `fc-cache -f`), or the PDF falls back to another font.

To retake the app screenshots after the sign-up screens change: `NODE_PATH=$(npm root -g) node shots.js` (serves the local build, pretends to be Singpass, hides demo-only parts: the prototype banner, Skip, and the "Singpass is in testing" note).
