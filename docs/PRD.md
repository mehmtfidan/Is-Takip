# Fyndelis Ürün ve Geliştirme Gereksinimleri

## Ürün Özeti

Fyndelis, kullanıcının Gmail hesabındaki iş başvurusu yazışmalarını şirket ve pozisyon bazında ilişkilendirip başvuru sürecini tek panelden takip etmesini sağlayan kişisel bir asistandır. Amaç ilan bulmak veya kullanıcı adına başvuru yapmak değil; başvuru yanıtlarını, önemli gelişmeleri ve gerekli aksiyonları kaçırmamaktır.

Ürün ilk olarak kişisel kullanım ve davetli arkadaşlarla sınırlı test için hazırlanır. Veri modeli en baştan çok kullanıcılı olmalı; kullanıcılar birbirlerinin e-postalarını, başvurularını veya istatistiklerini görememelidir.

Başarı; başvuru mesajlarını doğru ayıklamak, aynı şirket/pozisyona ait yazışmaları tek kayıtta toplamak, mülakat ve belge taleplerini görünür kılmak ve her otomatik öneriyi dayandığı e-posta kanıtıyla açıklayabilmektir.

## Kullanıcı Akışı

1. Kullanıcı davetli e-posta adresiyle Google üzerinden oturum açar. Gmail okuma izni girişten ayrı istenir.
2. Kullanıcı Gmail hesabını yalnızca gerekli okuma izniyle bağlar.
3. İlk tarama, tüm gelen kutusunu kopyalamak yerine tarih aralığı ve arama sinyalleriyle aday mesajları bulur.
4. Sistem mesaj türünü, şirketi, pozisyonu, tarihi ve olası aksiyonu çıkarır; mevcut başvuru ile eşleşme önerir.
5. Gönderildiği açıkça doğrulanan başvurular, pozisyon bilgisi eksik olsa bile yinelenen kayıt kontrolüyle otomatik oluşturulur veya mevcut kayda bağlanır; eksik alanlar sonradan düzenlenebilir. İlan ve başvuru davetleri tek başına başvuru oluşturmaz.
6. Sonraki taramalarda yinelenen mesajlar işlenmez; değişiklikler kanıt ve aktivite geçmişiyle gösterilir.

## Kapsam

### MVP

- Başvuru kaydı oluşturma ve düzeltme
- Başvuruları listeleme, arama ve filtreleme
- Dashboard ve temel istatistikler
- Durum geçmişi, e-posta kanıtları, notlar ve hatırlatmalar
- Gmail bağlantısı, ilk tarama, periyodik senkronizasyon ve elle senkronizasyon
- Mesaj sınıflandırma, belirsiz iletiler için eşleştirme kontrolü ve başvuru geçmişi
- Davetli kullanıcılar için hesap ayrımı ve kendi verisini silme

### MVP Dışında

- Kullanıcı adına otomatik iş başvurusu
- LinkedIn, Kariyer.net, Indeed veya başka sayfalardan ilanı otomatik çekme
- Chrome uzantısı, Outlook ve yerel mobil uygulamalar
- Gelişmiş AI sohbeti ve CV/ATS analizi
- Herkese açık üyelik, ücretli planlar ve ekip yönetimi

## Temel Ekranlar

- **Genel Bakış:** Toplam başvuru, benzersiz geri dönüş alınan başvuru sayısı ve oranı, mülakatlar, yanıt bekleyenler ve son hareketler.
- **Başvurularım:** Şirket, pozisyon, başvuru tarihi, kaynak, durum, CV sürümü ve son hareket; arama ve filtreleme.
- **Başvuru Detayı:** Özet, ilişkili e-postalar, durum geçmişi, notlar, son tarih ve aksiyon.
- **E-postalar:** Sinyal taşıyan eşitlenmiş iletileri görme; belirsiz iletiyi mevcut başvuruya bağlama veya yok sayma.
- **Takvim / Hatırlatmalar:** Mülakat, telefon görüşmesi, belge teslimi ve takip tarihleri.
- **Bağlantılar:** Gmail hesabı, bağlantı durumu, son senkronizasyon, yenileme ve kaldırma.
- **Ayarlar:** Senkronizasyon ve bildirim tercihleri, gizlilik, hesap ve veri silme.

## Mesaj Türleri ve Başvuru Durumları

Mesaj sınıflandırması ile başvuru durumu ayrı kavramlardır. Belirsiz mesaj otomatik olarak durum değiştirmez; inceleme kuyruğuna gider.

| Mesaj türü | Beklenen davranış |
| --- | --- |
| Başvuru alındı | Yeni başvuru oluştur veya mevcut kayda iliştir. |
| Değerlendiriliyor | Kanıtla ilişkilendir; bekleyen olarak göster. |
| Başvuru görüntülendi / CV indirildi | E-posta gelişmesi olarak başvuru geçmişinde göster; tek başına kayıtlı durumu değiştirme. |
| Ek bilgi / belge | Aksiyon oluştur, mümkünse son tarihi çıkar. |
| Mülakat daveti | Mülakat aşamasını öner; tarih ve saati çıkar, kullanıcıya göster. |
| Olumlu sonuç | Olumlu gelişme olarak işaretle; kullanıcı onayı iste. |
| Olumsuz sonuç | Ret önerisini e-posta kanıtıyla göster; kullanıcı düzeltebilsin. |
| Genel / belirsiz | Otomatik durum değişikliği yapma; kullanıcı incelemesine bırak. |

Başvuru durum kodları: `applied`, `in_review`, `action_required`, `interview`, `offer`, `rejected`, `withdrawn`.

Kurallar:

- “Yanıt bekliyor” ayrı durum değildir; `applied` ve `in_review` kayıtlarının filtresidir.
- Kullanıcının elle yaptığı durum düzeltmesini senkronizasyon ezemez. Çelişen yeni bilgi onaya düşer.
- Daha eski tarihli e-posta mevcut durumu geriye çekemez.
- “Sonraki aşama” tek başına teklif sayılmaz; teklif gibi kritik sonuçlar onaylanır.
- Yalnızca başvurunun gönderildiğini/alındığını açıkça doğrulayan ileti otomatik başvuru oluşturabilir. Şirket veya pozisyon çıkarılamazsa düzenlenebilir “bilgi bekleniyor” alanı kullanılır; var olan eşleşmenin durumu otomatik değiştirilmez. Birden fazla mevcut kayıtla eşleşen ileti incelemede kalır.
- Aynı şirketteki farklı pozisyonlar birleştirilmez. Bir e-posta birden fazla başvuruyla eşleşiyorsa sistem seçim ister.
- Yalnızca “iş” sözcüğünü içerdiği için mesaj başvuru sayılmaz; bülten, pazarlama, ilan önerisi ve ağ bildirimleri elenir.
- Geri dönüş sayısı başvuru başına bir kez hesaplanır; sınıflandırılmış ve başvuruya ilişkilendirilmiş yanıt/gelişmeler veya `in_review`, `action_required`, `interview`, `offer`, `rejected` aşamaları sinyal sayılır. Başvuru onayı e-postası tek başına işverenden geri dönüş sayılmaz.

## Gmail Tarama ve Senkronizasyon

- İlk bağlantıda kullanıcıya sınırlı tarih aralığı (ör. 6 veya 12 ay) seçtir; varsayılan aralık kısıtlı olsun.
- Gmail aramasında Türkçe ve İngilizce başvuru, kariyer, işe alım, mülakat ve değerlendirme terimlerini kullan.
- Spam ve promosyonları varsayılan olarak dışarıda tut; Gmail etiket davranışını gerçek hesapla doğrula.
- Önce aday mesaj kimliklerini ve başlıkları al; yalnızca aday mesajın gerekli içeriğini analiz et.
- Mesaj ve thread kimliklerini, son tarama imlecini sakla; aynı mesajı ikinci kez işleme.
- İlk taramayı Worker limitlerine takılmamak için küçük, imleçli partiler halinde yap.
- İlk sürümde yaklaşık 3 saatte bir kontrol ve kullanıcının başlatabildiği “Şimdi senkronize et” akışı hedeflenir. Push/watch zorunlu değildir.
- Her senkronizasyonda başlangıç/bitiş, bulunan mesaj, yeni başvuru, eşleşme ve hata sayıları tutulur.
- `history_id` geçersizleşirse sınırlı tarih aralığında yeniden tara.
- LinkedIn/Kariyer.net gibi platformların gönderen adresini işveren sayma; şirketi konu ve içerikten çıkar.
- Eşleşme ve durum değişikliği önerilerinde güven puanı ve kanıt göster; belirsiz veya kritik değişikliği onaya bırak.

## Teknik Mimari

| Katman | Seçim | Sorumluluk |
| --- | --- | --- |
| Frontend | React, TypeScript, Vite, Tailwind CSS | Responsive web ve PWA'ya hazır arayüz. |
| API | Cloudflare Workers, Hono | Oturum, yetkilendirme, OAuth callback ve senkronizasyon API'leri. |
| Veritabanı | Cloudflare D1 (SQLite) | Kullanıcı, başvuru, mesaj ve aktivite verisi. |
| Zamanlanmış işler | Workers Cron Triggers | Periyodik kontrol ve senkronizasyon kuyruğu. |
| E-posta | Gmail API | Mesaj arama, metadata ve gerekli içeriği okuma. |
| Sınıflandırma | Önce kurallar, sonra sağlayıcıdan bağımsız AI modülü | Mesaj türü, şirket, pozisyon, tarih ve aksiyon çıkarımı. |
| Dağıtım | Cloudflare Pages veya Worker Assets | Web arayüzü ve API dağıtımı. |

İş mantığı servis katmanlarında tutulmalı; API sözleşmesi istemciye bağımlı olmamalıdır. Böylece ileride farklı veritabanı, AI sağlayıcısı, tarayıcı uzantısı veya mobil istemci eklenebilir.

## İlk Veri Modeli

- `users`: `id`, `email`, `display_name`, `created_at`
- `mail_accounts`: `id`, `user_id`, `provider`, `provider_email`, şifreli yenileme tokenı, kapsamlar ve bağlantı durumu
- `sync_state`: hesap ve kullanıcı kimliği, `last_history_id`, sonraki/son başarılı senkronizasyon, durum
- `email_messages`: kullanıcı ve hesap kimliği, provider message/thread kimlikleri, gönderen, konu, tarih, kısa özet, sınıflandırma, güven, inceleme durumu ve önerilen durum
- `applications`: kullanıcı, şirket, rol, kaynak, başvuru tarihi, durum, CV sürümü, notlar ve kullanıcı durum kilidi
- `application_emails`: başvuru/e-posta ilişkisi, eşleşme nedeni ve kullanıcı kimliği
- `application_events`: başvuru, olay türü, eski/yeni durum, kaynak e-posta, tarih ve kullanıcı kimliği
- `reminders`: kullanıcı, başvuru, başlık, son tarih ve tamamlanma zamanı
- `invites`: davetli e-posta, davet ve kabul zamanı

Tüm kullanıcı verilerinde sahiplik sunucu tarafında doğrulanır; API, istemcinin gönderdiği `user_id` değerine güvenmez. Benzersizlik: `(mail_account_id, provider_message_id)` ve `(application_id, email_message_id)`. Tarihler UTC saklanır ve varsayılan olarak `Europe/Istanbul` gösterilir.

Şema değişiklikleri sıralı SQL migration dosyalarıyla yapılır. Faz 0'da ürün şeması yoktur.

## Güvenlik ve Gizlilik

- E-posta yalnızca kullanıcının açık izniyle okunur; gönderme, silme, arşivleme veya etiket değiştirme kapsamı istenmez.
- Gmail izni yalnızca `gmail.readonly` olmalıdır.
- OAuth tokenları istemci depolamasına konmaz; backend'de şifreli tutulur.
- Tam e-posta gövdesini kalıcı saklama. Başvuru takibi için gerekli minimum alan, kısa özet ve Gmail mesaj bağlantısını tercih et.
- Pozisyon ve gönderim teyidi çıkarımı için gerekli gövde içeriği yalnızca işlem sırasında kullanılabilir; yalnızca çıkarılan şirket/pozisyon ve sınıflandırma sinyali saklanır.
- E-posta gövdesini, tokenları veya kişisel içeriği loglama.
- Bağlantıyı kesme, token iptali, yeniden bağlanma ve kullanıcının kendi verisini silme akışları olmalıdır.
- Her test kullanıcısı kendi Google hesabını bağlar; ortak posta kutusu kullanılmaz.
- OAuth test kullanıcı allowlist'i ve test modundaki token süresi ürün planına dahildir. Google'ın doğrulama ve token politikalarını yayına çıkmadan önce güncel resmi belgelerden yeniden kontrol et.
- `gmail.readonly` restricted kapsamdır. Test modunda temel kimlik kapsamları dışındaki refresh tokenların süresi kısalabilir; yeniden yetkilendirme akışını planla.

## Fazlar ve Tamamlanma Ölçütleri

| Gereksinim | Faz | Kabul ölçütü |
| --- | --- | --- |
| G0 – Proje iskeleti | 0 | Yerelde açılır; lint, test ve build geçer; README ve `.env.example` hazırdır. |
| G1 – Başvuru yönetimi | 1 | Ekle, düzenle, sil, ara, filtrele; her durum değişikliği geçmişe yazılır. |
| G2 – Dashboard ve hatırlatmalar | 1 | Dashboard sayıları veritabanıyla tutarlıdır; hatırlatma eklenir ve tamamlanır. |
| G3 – Giriş ve izolasyon | 2 | Davetsiz giriş reddedilir; kullanıcı A, B'nin kayıtlarına erişemez. |
| G4 – Gmail bağlantısı | 3 | Yalnızca `gmail.readonly`; token şifreli; bağlantı kesilebilir. |
| G5 – Tarama | 4 | Tarih aralığı seçilir; aynı mesaj tekrar işlenmez. |
| G6 – Sınıflandırma ve eşleştirme | 5 | Kanıt ve güven puanı görünür; kesin gönderim teyitleri otomatik kaydedilir, belirsiz iletiler mevcut başvuruya bağlanır veya yok sayılır; teyitsiz ileti yeni başvuru oluşturmaz. |
| G7 – Otomatik takip | 6 | Elle ve yaklaşık 3 saatte bir çalışır; son başarı ve hata görünür. |
| G8 – Silme ve kapalı test | 7 | Hesap silme tüm kullanıcı kayıtlarını ve tokenları kaldırır; test listesi geçer. |
| G9 – İyileştirme | 8 | Yanlış pozitif ve negatifler ölçülür ve raporlanır. |

Faz sırası:

0. Ürün temeli ve araç zinciri; iş özelliği ekleme.
1. Gmail olmadan manuel başvuru yönetimi, dashboard ve hatırlatmalar; yerel geliştirici kullanıcısı üretimde kapalı.
2. Google girişi, davetli listesi, güvenli oturum ve kullanıcı izolasyonu.
3. Girişten ayrı Gmail OAuth bağlantısı, state doğrulaması, şifreli token saklama, iptal ve yeniden bağlanma.
4. Tarih aralığı, Gmail sorguları, partili tarama ve yinelenen mesaj kontrolü.
5. Kural tabanlı sınıflandırma/eşleştirme, güven puanı ve belirsiz iletileri ilişkilendirme akışı; AI servisi ekleme.
6. Cron, imleç, `history_id` geri dönüşü, aktivite akışı ve hata kayıtları.
7. Davetli kapalı test, hesap/veri silme ve yayın öncesi güvenlik kontrolü.
8. Geri bildirimle yanlış sınıflandırma ölçümü, bildirim tercihleri, performans ve küçük UX iyileştirmeleri.
9. Daha sonraki genişleme: tarayıcı uzantısı ve diğer e-posta sağlayıcıları.

Her fazda yalnızca o fazın kapsamı uygulanır. Önce plan ve dosya/test listesi çıkarılır; görevler küçük, test edilebilir adımlara ayrılır. Gmail entegrasyonundan önce manuel akış tamamlanıp korunur. Demo veri gerçek kullanıcı verisinden ayrıdır. Gizli bilgi repoya konmaz.

## Kabul ve Test Kriterleri

- OAuth reddi veya bozuk bağlantı kullanıcıya açık hata verir; uygulama bağlıymış gibi davranmaz.
- Aynı mesaj ikinci başvuru veya ikinci aktivite oluşturmaz.
- Aynı şirketin farklı pozisyonları yanlışlıkla birleştirilmez; belirsiz çoklu eşleşmede kullanıcı seçim yapar.
- Mülakat tarih/saat dilimi doğru yorumlanır; belirsiz tarih onay ister.
- Ret gibi kritik durumlar kanıtla gösterilir ve kullanıcı tarafından düzeltilebilir.
- A kullanıcısının API çağrıları B verisine erişemez.
- Gmail erişimi kaldırılınca senkronizasyon durur ve yeniden bağlanma yolu görünür.
- Senkronizasyon hatası sessizce yutulmaz; son başarı ve güvenli hata bilgisi gösterilir.
- Elle düzeltilen durum sonraki senkronizasyonda değişmez; eski e-posta durumu geriye çekmez.
- Sınıflandırma, kişisel bilgileri temizlenmiş en az 100 etiketli örnekle ölçülür. Başlangıç hedefi; mülakat, belge talebi ve teklif mesajlarını en az %95 yakalamak ve başvuru olarak işaretlenenlerde en az %90 doğruluk sağlamaktır.
- Hesap silinince kullanıcının tüm kayıtları ve tokenları kaldırılır.

## Riskler ve Sonraki Fikirler

| Risk | Azaltma |
| --- | --- |
| Gmail OAuth doğrulaması | Önce kişisel kullanım ve sınırlı davetli test; allowlist ve token ömrünü planla. |
| Yoğun gelen kutusu | Tarih aralığı ve sorgu tabanlı aday tarama; tüm postayı kopyalama. |
| Yanlış sınıflandırma | Güven puanı, kanıt gösterimi ve kritik değişikliklerde kullanıcı onayı. |
| Aynı şirketten çok e-posta | Thread/message kimliği, şirket/pozisyon eşleştirmesi ve yinelenen kayıt kontrolü. |
| Maliyet | Önce ücretsiz katmanlar ve kural tabanlı analiz; kullanım arttıkça maliyet takibi. |
| Sağlayıcı değişikliği | İş mantığını servislerde ayır ve API sözleşmesini kararlı tut. |

Sonraki sürümler: Chrome uzantısı, CV sürüm takibi, ilan-CV eşleştirmesi, Outlook, gelişmiş AI takip asistanı, web/push bildirimleri, PWA/mobil deneyim ve genel kullanıma açılma.

## Resmî Kaynaklar

- [Gmail API OAuth kapsamları](https://developers.google.com/workspace/gmail/api/auth/scopes)
- [Google OAuth 2.0](https://developers.google.com/identity/protocols/oauth2)
- [Restricted scope doğrulaması](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)
- [Google OAuth uygulama durumları](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview)
- [Cloudflare D1 limitleri](https://developers.cloudflare.com/d1/platform/limits/)
- [Cloudflare D1 fiyatlandırması](https://developers.cloudflare.com/d1/platform/pricing/)