# UYAP Vatandaş Toplu Evrak İndirici (Chrome Eklentisi - MV3)

`https://vatandas.uyap.gov.tr/*` üzerinde çalışan, **%100 istemci tarafında (client-side)** işleyen, harici hiçbir sunucuya veya CDN'e veri göndermeyen açık kaynaklı toplu evrak indirici ve yerel PDF dönüştürücü Chrome eklentisidir.

## Gizlilik ve Güvenlik İlkeleri

- `host_permissions` kesinlikle yalnızca `["https://vatandas.uyap.gov.tr/*"]` olarak tanımlıdır.
- Strict CSP (`script-src 'self'`, `font-src 'self'`) etkindir; dışarıdan hiçbir script, font veya stil yüklenmez.
- Sıfır analitik, sıfır telemetri, sıfır harici ağ isteği. Tüm UDF/TIFF → PDF dönüşümleri ve ZIP paketleme işlemleri tamamen tarayıcınız içinde gerçekleşir.

## Özellikler

- **Seçimli ve Toplu Evrak Keşfi:** Sayfalanmış evrak ağacı (`dosya_evrak_bilgileri_brd.ajx`), alt klasörler ve ekler eksiksiz taranır; `"Son 20 Evrak"` tekrarları gerçek kategori klasörü lehine tekilleştirilir.
- **Çoklu Dava Kuyruğu:** Birden fazla davayı sıraya ekleyip arka arkaya indirebilirsiniz.
- **Klasör Yapısı ve Güvenli Adlandırma:** `{MahkemeAdi}_{EsasNo}/{EvrakTuru}/{YYYY-MM-DD}_{EvrakAdi}_{EvrakId}.{uzanti}` yapısını korur. Türkçe karakterleri korur, Windows yasaklı karakterlerini temizler, 260 karakter yol limiti için güvenli kısaltma yapar ve çakışmaları numaralandırır.
- **3 Dönüştürme Modu (%100 Çevrimdışı):**
  1. **Sadece Orijinal:** UYAP'tan geldiği biçimde indirir.
  2. **Sadece PDF:** `.udf` ve çok sayfalı `.tif`/`.tiff` dosyalarını yerel olarak PDF'e çevirir; diğer formatları korur.
  3. **Orijinal + PDF (Önerilen):** Hukuki/e-imza geçerliliği için orijinalleri korur, PDF kopyalarını ayrı bir `PDF/` alt klasörüne (veya yanına) ekler.
- **Yerel Türkçe TTF Fontlar:** `public/fonts/Tinos-{Regular,Bold,Italic,BoldItalic}.ttf` eklenti paketinin içine gömülüdür (`ğ, ü, ş, ı, İ, ö, ç, Ğ, Ü, Ş, Ö, Ç` tam destek).
- **E-İmza Bilgi Notu:** `.udf` arşivinde `sign.sgn` (ayrık CMS/PKCS#7 imza) varsa isteğe bağlı olarak PDF sonuna bilgilendirme notu eklenir.
- **Hata Toleransı:** Bozuk veya dönüştürülemeyen dosyalar indirmeyi durdurmaz; orijinali arşive kaydedilir ve `_indirme_raporu.txt` dosyasına işlenir.
- **UYAP Engel Koruması ve Oturum Kurtarma:**
  - Ayarlanabilir bekleme süresi (varsayılan `1500–2500 ms` + jitter) ve periyodik mola (`18` evrakta `5–8 sn`).
  - Magic-byte doğrulaması (`PDF`, `ZIP/UDF`, `TIFF`, `JPEG`, `PNG`, `OLE2`, `RTF`), gerçek HTML belgeleri (örn. Vekalet Pulu Makbuzu) ile hata sayfası ayrımı ve *"Evrak UYAP sistemine yüklenmemiş"* tespiti.
  - `IndexedDB` tabanlı Duraklat / Devam Et ve oturum düşme kurtarması.
- **Artımlı İndirme:** Her ZIP içine `_manifest.json` eklenir. Aynı davayı tekrar indirirken önceki manifesti veya eski `.zip` dosyasını seçerek yalnızca yeni evrakları indirebilirsiniz.
- **Çıktı Seçenekleri:** Tek düzenli `.zip` arşivi veya opsiyonel **File System Access API** ile doğrudan seçilen yerel klasöre yazma.
- **Keşif / Debug Modu:** UYAP ileride endpoint değiştirirse pasif XHR/fetch gözlemcisiyle yeni şablonları yakalayabilme.

## Geliştirme, Test ve Derleme

Windows PowerShell üzerinde `ExecutionPolicy` nedeniyle `npm.cmd` kullanılması önerilir:

```powershell
npm.cmd install
npm.cmd run test          # Birim testleri (Vitest)
npm.cmd run test:convert  # Sentetik Türkçe UDF ve çok sayfalı TIFF doğrulaması
npm.cmd run typecheck     # TypeScript kontrolü
npm.cmd run build         # dist/ altında MV3 eklenti paketini üretir
```

### Gerçek `.udf` veya `.tiff` Dosyanızı Yerel Olarak Test Etme

```powershell
npm.cmd run test:convert -- "C:\yol\ornek.udf"
npm.cmd run test:convert -- "C:\yol\evraklar_klasoru"
```

## Chrome'a Kurulum (Paketlenmemiş Öğe Yükle)

1. `npm.cmd run build` komutunu çalıştırın; `c:\Users\mygok\uyp\dist` klasörü oluşturulacaktır.
2. Chrome (veya Brave / Edge) adres çubuğuna `chrome://extensions` yazıp açın.
3. Sağ üstteki **Geliştirici modu (Developer mode)** anahtarını açın.
4. **Paketlenmemiş öğe yükle (Load unpacked)** butonuna tıklayın ve `dist` klasörünü seçin.
5. `https://vatandas.uyap.gov.tr` adresine gidip e-Devlet ile giriş yapın. Sağ alttaki **Evrak İndirici** butonundan veya araç çubuğu ikonundan yan paneli açın.

## Açık Kaynak Atıfları

UYAP Vatandaş Portal endpoint referansları, kenar durumu tespitleri ve gömülü font lisansı detayları için [NOTICE](NOTICE) dosyasına bakın.
