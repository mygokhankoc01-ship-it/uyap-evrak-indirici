# Yerel Türkçe TTF Font Klasörü

Bu klasör, %100 çevrimdışı PDF üretiminde (`pdf-lib` + `@pdf-lib/fontkit`) kullanılan ve Türkçe karakterleri (`ğ, ü, ş, ı, İ, ö, ç, Ğ, Ü, Ş, Ö, Ç`) eksiksiz destekleyen **Tinos** font ailesini (Times New Roman metrik uyumlu) içerir:

- `Tinos-Regular.ttf`
- `Tinos-Bold.ttf`
- `Tinos-Italic.ttf`
- `Tinos-BoldItalic.ttf`

## Lisans ve Kaynak

- Kaynak: Google Fonts (`ofl/tinos`) — SIL Open Font License 1.1. Dört dosya, Google Fonts deposundaki ofl/tinos fontlarıyla Git blob SHA'ları üzerinden eşleşir. Lisans metni: [OFL.txt](OFL.txt).
- Güvenlik ve Çevrimdışı Çalışma: Manifest V3 sıkı CSP politikası gereği dışarıdan (CDN) hiçbir font yüklenmez. Tüm `.ttf` dosyaları eklenti paketine dahil edilir ve `chrome.runtime.getURL('fonts/...')` üzerinden okunur.
