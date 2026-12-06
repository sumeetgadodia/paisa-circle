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
print("Generated synthetic local receipt fixture")
