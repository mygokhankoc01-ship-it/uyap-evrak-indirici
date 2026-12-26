# Gizlilik / Privacy

Bu bağımsız tarayıcı eklentisi, kullanıcının kendi yetkili UYAP Vatandaş Portal oturumunda seçtiği evrakları yerel olarak arşivler. UYAP veya Adalet Bakanlığının resmî ürünü değildir.

- İndirme istekleri UYAP Vatandaş Portalına gönderilir; UDF/TIFF dönüşümü ve ZIP üretimi tarayıcıda yapılır.
- Ayrı bir hesap, harici dönüştürme sunucusu, analitik veya telemetri kullanılmaz.
- Devam etme ve artımlı indirme için tarayıcıdaki IndexedDB'de belge baytları, dosya adları, iş durumu ve evrak/dava kimlikleri içeren manifestler saklanabilir. Ayarlar ve sınırlı tanılama meta bilgileri Chrome yerel depolamasında bulunabilir. Bu veritabanları özel bir uygulama şifrelemesiyle korunmaz; cihazın ve tarayıcı profilinin güvenliğini sağlayın.
- İndirilen ZIP/PDF/orijinal evraklar seçtiğiniz yerel klasörde bulunur. Arşivleri ve tanılama verilerini üçüncü kişilerle paylaşmadan önce içeriği kontrol edin.
- Keşif modu isteğe bağlıdır. Ham istek gövdeleri, yanıt içerikleri ve sorgu parametresi değerleri tanılama için toplanmaz. Tanılama ekranındaki Temizle düğmesiyle kayıtları kaldırabilirsiniz.
- Son dava önbelleğini eklentinin ilgili kontrolüyle temizleyebilirsiniz. Tüm eklenti yerel verilerini kaldırmak için tarayıcıdan eklentiyi kaldırın; dışarı aktardığınız dosyaları ayrıca silmeniz gerekir.
- Yalnızca yetkili olduğunuz evrakları indirin ve UYAP tarafından uygulanan erişim kurallarına uyun. İmzalı belgelerin orijinallerini saklayın.

## English summary

Downloads contact the official UYAP Citizen Portal. Conversion and archive creation run locally. Resume support may retain document bytes, identifiers, names and manifests in the browser's local storage. The extension does not provide separate application-level encryption; protect your device and browser profile. No analytics, telemetry or remote conversion servers are included. Optional diagnostics retain only restricted request metadata, not bodies, response content or query values. Delete local caches using the extension controls or remove the extension to remove its stored profile data; exported files must be removed separately.

Report privacy or security issues as described in [SECURITY.md](SECURITY.md).
