# UYAP Vatandaş Toplu Evrak İndirici (Chrome Eklentisi - MV3)

[English documentation](README.en.md)

UYAP Vatandaş Portal'da oturum açmış kullanıcının erişim yetkisi bulunan evrakları düzenli bir arşive indirmesine yardımcı olan, yerel PDF dönüştürme özellikli bağımsız Chrome/Chromium eklentisi (Manifest V3). UYAP veya T.C. Adalet Bakanlığı ile bağlantılı resmî bir ürün değildir.

## Gizlilik ve Güvenlik İlkeleri

- `host_permissions` kesinlikle yalnızca `["https://vatandas.uyap.gov.tr/*"]` olarak tanımlıdır.
- Strict CSP (`script-src 'self'`, `font-src 'self'`) etkindir; dışarıdan hiçbir script, font veya stil yüklenmez.
- Analitik veya telemetri yoktur. İndirme işlemleri UYAP ile iletişim kurar; UDF/TIFF → PDF dönüşümleri ve ZIP paketleme işlemleri tarayıcınız içinde gerçekleşir.
- Evraklar, devam ettirme bilgileri ve manifestler yerel tarayıcı depolamasında kalabilir. Paylaşılan bilgisayarlarda dikkatli olun ve işiniz bittikten sonra önbelleği temizleyin. Ayrıntılar: [Gizlilik](PRIVACY.md).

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
- **Sunucuya Saygılı İndirme ve Oturum Kurtarma:**
  - Ayarlanabilir bekleme süresi (varsayılan `1500–2500 ms` + jitter) ve periyodik mola (`18` evrakta `5–8 sn`).
  - Magic-byte doğrulaması (`PDF`, `ZIP/UDF`, `TIFF`, `JPEG`, `PNG`, `OLE2`, `RTF`), gerçek HTML belgeleri (örn. Vekalet Pulu Makbuzu) ile hata sayfası ayrımı ve *"Evrak UYAP sistemine yüklenmemiş"* tespiti.
  - `IndexedDB` tabanlı Duraklat / Devam Et ve oturum düşme kurtarması.
- **Artımlı İndirme:** Her ZIP içine `_manifest.json` eklenir. Aynı davayı tekrar indirirken önceki manifesti veya eski `.zip` dosyasını seçerek yalnızca yeni evrakları indirebilirsiniz.
- **Çıktı Seçenekleri:** Tek düzenli `.zip` arşivi veya opsiyonel **File System Access API** ile doğrudan seçilen yerel klasöre yazma.
- **Keşif / Debug Modu:** Geliştiriciler için isteğe bağlı, yalnızca sınırlandırılmış istek meta bilgilerini gösteren pasif ağ gözlemcisi; ham istek veya yanıt içeriğini kaydetmez.

## Ekran görüntüleri

Gerçek v0.1.0 arayüzünden alınan ekran görüntülerindeki mahkeme, dava, evrak ve işlem kayıtlarına ait özel bilgiler geri döndürülemez biçimde maskelenmiştir. Keşif ekranı, gizlilik iyileştirmelerinden önceki arayüzü gösterir; güncel sürüm yalnızca sınırlandırılmış meta bilgilerini işler.

<table>
  <tr>
    <td align="center"><a href="docs/screenshots/01-evraklar.png"><img src="docs/screenshots/01-evraklar.png" width="210" alt="Evraklar sekmesi"></a><br>Evraklar</td>
    <td align="center"><a href="docs/screenshots/02-evrak-agaci.png"><img src="docs/screenshots/02-evrak-agaci.png" width="210" alt="Maskelenmiş evrak ağacı"></a><br>Evrak ağacı</td>
    <td align="center"><a href="docs/screenshots/03-indirme.png"><img src="docs/screenshots/03-indirme.png" width="210" alt="Maskelenmiş indirme ilerlemesi"></a><br>İndirme durumu</td>
  </tr>
  <tr>
    <td align="center"><a href="docs/screenshots/04-ayarlar.png"><img src="docs/screenshots/04-ayarlar.png" width="210" alt="Ayarlar"></a><br>Dönüştürme ayarları</td>
    <td align="center"><a href="docs/screenshots/05-kesif.png"><img src="docs/screenshots/05-kesif.png" width="210" alt="Keşif ekranı"></a><br>Keşif / Debug</td>
  </tr>
</table>


## Gerçek kullanım doğrulaması

26 Aralık 2026 tarihinde proje geliştiricisi tarafından bildirilen gerçek kullanım testi: 191 evrak içeren bir dava arşivinin toplu indirme, PDF dönüştürme ve ZIP paketleme akışı sorunsuz tamamlandı. Bu tek bir kullanım deneyimidir; tüm dosyaların veya portal sürümlerinin desteklendiği garantisi değildir. Gerçek dava evrakları, kimlik bilgileri ve dosya numaraları depoya eklenmez.

## Geliştirme, Test ve Derleme

Node.js 22 ve npm önerilir.

Windows PowerShell üzerinde `ExecutionPolicy` nedeniyle `npm.cmd` kullanılması önerilir:

```powershell
npm.cmd ci
npm.cmd run test          # Birim testleri (Vitest)
npm.cmd run test:convert  # Sentetik Türkçe UDF ve çok sayfalı TIFF doğrulaması
npm.cmd run typecheck     # TypeScript kontrolü
npm.cmd run build         # dist/ altında MV3 eklenti paketini üretir
npm.cmd run pack          # release/ altında yüklenebilir ZIP
```

### Gerçek `.udf` veya `.tiff` Dosyanızı Yerel Olarak Test Etme

```powershell
npm.cmd run test:convert -- "C:\yol\ornek.udf"
npm.cmd run test:convert -- "C:\yol\evraklar_klasoru"
```

**Yayımlama notu:** Kaynak kodu yayımlanır. Fontkit bağımlılığının upstream telif bildirimi eksik olduğu için hazır ZIP dağıtımı şu an bekletilmektedir; kendi cihazınızda yukarıdaki adımlarla derleyebilirsiniz. [Açıklama](licenses/fontkit-1.1.1-NOTICE.md).

## Chrome'a Kurulum (Paketlenmemiş Öğe Yükle)

1. `npm.cmd run build` komutunu çalıştırın; proje kökündeki `dist/` klasörü oluşturulacaktır.
2. Chrome (veya Brave / Edge) adres çubuğuna `chrome://extensions` yazıp açın.
3. Sağ üstteki **Geliştirici modu (Developer mode)** anahtarını açın.
4. **Paketlenmemiş öğe yükle (Load unpacked)** butonuna tıklayın ve `dist` klasörünü seçin.
5. `https://vatandas.uyap.gov.tr` adresine gidip e-Devlet ile giriş yapın. Sağ alttaki **Evrak İndirici** butonundan veya araç çubuğu ikonundan yan paneli açın.

## Açık Kaynak Atıfları

Projenin kendi kaynak kodu [Apache License 2.0](LICENSE) ile sunulur. Üçüncü taraf bileşenler kendi lisanslarına tabidir; [NOTICE](NOTICE) ve [font lisansına](public/fonts/OFL.txt) bakın.

Katkılar için [CONTRIBUTING.md](CONTRIBUTING.md), güvenlik sorunları için [SECURITY.md](SECURITY.md) dosyalarını kullanın.

Yalnızca erişim yetkiniz bulunan evrakları indirin. Dönüştürülmüş PDF, imzalı özgün UDF'nin yerine geçmez; hukuki kullanım için orijinal dosyaları da saklayın.
