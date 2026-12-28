# İşKanka geliştirme kuralları

- Ürün kararları ve kabul ölçütleri için `docs/PRD.md` kaynak belgedir.
- Yalnızca açıkça istenen fazı ve kabul ölçütlerini uygula. Faz 0 altyapı kapsamındadır; ürün akışları ekleme.
- TypeScript strict kipini koru. Küçük ve tek sorumluluklu modüller ile açık türleri tercih et; sorunları `any` ile gizleme.
- React fonksiyon bileşenlerini ve yerleşik state kalıplarını kullan. Effect'leri yalnızca dış sistemlerle eşitleme gerektiğinde ekle; ölçülmüş veya açık bir ihtiyaç yoksa memoization kullanma.
- İş kurallarını sunucuda doğrula. Kullanıcı sahipliğini istemciden gelen `user_id` değerinden değil, doğrulanmış oturumdan belirle.
- Gmail erişimi salt okunur (`gmail.readonly`) olmalı. OAuth tokenlarını tarayıcı depolamasına, loglara veya repoya koyma. E-posta gövdesini ya da kişisel içeriği loglama.
- Şema değişikliklerini onaylanmış migration dosyalarında yap. Aktif faz gerektirmedikçe migration ekleme.
- Başarısız kontrolleri analiz et, kapsam içindeki hataları düzelt ve aynı kontrolleri yeniden çalıştır. Hataları susturma veya kontrolleri geçirmek için güvenliği zayıflatma.
- Fazı bitirmeden önce `npm run lint`, `npm run test:frontend`, `npm run test:worker` ve `npm run build` komutlarını çalıştır.