"""Builds menu/assets/menu-qr.svg for the printable poster (menu/poster.html).
Usage: py ops/make_menu_qr.py https://<your-site>/menu/   (re-run after moving to Cloudflare Pages)."""
import sys, os
import qrcode, qrcode.image.svg
url = sys.argv[1] if len(sys.argv) > 1 else "https://subtainsaeed.github.io/rumi-pos/menu/"
if not url.startswith("https://"):
    sys.exit("URL must start with https://")
out = os.path.join(os.path.dirname(__file__), "..", "menu", "assets", "menu-qr.svg")
qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_H, box_size=10, border=2,
                   image_factory=qrcode.image.svg.SvgPathImage)
qr.add_data(url); qr.make(fit=True)
qr.make_image().save(out)
with open(os.path.join(os.path.dirname(out), "menu-qr.txt"), "w") as f: f.write(url + "\n")
print("QR for", url, "->", os.path.normpath(out))
