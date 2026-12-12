# Singpass User Journey (for the production app)

Singpass asks for this when you create the **production** app: their "Myinfo user journey template [Updated Sept 2026]", filled in, uploaded as a **PDF**.

- `Carriage user journey (draft).pdf`: what to upload, once step 3 has its screenshot.
- Step 3 needs a real screenshot of Singpass's **consent page** in staging (the page that lists Name and Date of birth, before tapping Agree). Claude can't open Singpass's login pages from its cloud computer, so the user takes it on their iPad.

To finish it:
1. Save the consent screenshot as `shots/3-consent.png` (or `.jpg`).
2. `python3 -I fill.py stage1.pptx "Carriage user journey.pptx"` (`stage1.pptx` is Singpass's template with its instruction and example slides removed).
3. Make the PDF with LibreOffice (the pptx skill's `scripts/office/soffice.py --headless --convert-to pdf`). Install the Poppins font first (Singpass's template font; e.g. the TTFs in the npm package `@expo-google-fonts/poppins`, copied to `~/.fonts`, then `fc-cache -f`), or the PDF falls back to another font.

To retake the app screenshots after the sign-up screens change: `NODE_PATH=$(npm root -g) node shots.js` (serves the local build, pretends to be Singpass, hides demo-only parts: the prototype banner, Skip, and the "Singpass is in testing" note).
