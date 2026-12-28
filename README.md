# İşKanka

E-posta merkezli iş başvurusu takip uygulaması. Faz 0 yalnızca çalışan proje iskeletini ve geliştirme araçlarını içerir; iş takibi veya Gmail entegrasyonu henüz eklenmemiştir.

## Gereksinimler

- Node.js 22.12 veya ustu
- npm 10 veya üstü

## Kurulum

```powershell
npm install
```

Ortam örneğini inceleyin. Gizli bilgi eklemeniz gereken bir ayar yoktur:

```powershell
Copy-Item .env.example .env.local
```

## Gelistirme

Web uygulaması ve API ayrı terminallerde çalışır:

```powershell
npm run dev:frontend
npm run dev:api
```

Worker yerel D1 bağlantısını Wrangler ile açar. `/health` endpoint'i veritabanında salt okunur `SELECT 1` sorgusuyla bağlantıyı denetler.

## Kontroller

```powershell
npm run lint
npm run test:frontend
npm run test:worker
npm run build
```

Uzak ortama deploy etmeden önce `apps/api/wrangler.toml` içindeki D1 veritabanı kimliğini gerçek Cloudflare D1 kaydıyla değiştirin. OAuth bilgileri veya kullanıcı verileri bu iskelete dahil değildir.