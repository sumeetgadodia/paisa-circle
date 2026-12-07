"""Generate a synthetic receipt for local intake tests; contains no user data."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

folder = Path(__file__).resolve().parent / "fixtures"
folder.mkdir(exist_ok=True)
image = Image.new("RGB", (800, 600), "white")
draw = ImageDraw.Draw(image)
font = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial.ttf", 34)
draw.multiline_text((60, 60), "TEST GROCERY SHOP\nRECEIPT\nDate: 2026-12-05\n\nGroceries        INR 850.00\nTOTAL           INR 850.00", fill="black", font=font, spacing=18)
image.save(folder / "receipt.png")
image = Image.new("RGB", (1000, 1100), "white")
draw = ImageDraw.Draw(image)
draw.multiline_text((50, 40), "TEST SUPERMARKET\nGST INVOICE 00241\nDate: 05/12/2026\n\nMilk 2 x 60                  120.00\nRice 1 x 450                 450.00\nApples 2 x 100               200.00\nSoap 2 x 40                   80.00\n--------------------------------\nSUBTOTAL                     850.00\nDISCOUNT                     -50.00\nGST                           40.00\nGRAND TOTAL INR              840.00\nCASH TENDERED               1000.00\nCHANGE                       160.00", fill="black", font=font, spacing=18)
image.save(folder / "supermarket.png")
Image.new("RGB", (800, 600), "white").save(folder / "blank.png")
print("Generated synthetic local receipt fixture")
