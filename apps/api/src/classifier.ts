export type EmailClassification = {
  messageType: "application_received" | "viewed" | "cv_downloaded" | "document_request" | "interview" | "offer" | "rejected" | "in_review" | "general";
  confidence: number;
  suggestedStatus: "applied" | "in_review" | "action_required" | "interview" | "offer" | "rejected" | null;
  evidence: string;
};

const platformDomains = [
  "linkedin.com",
  "kariyer.net",
  "indeed.com",
  "yenibiris.com",
  "eleman.net",
  "iskur.gov.tr",
  "gmail.com",
  "greenhouse-mail.io",
  "greenhouse.io",
  "lever.co",
  "myworkday.com",
  "myworkdayjobs.com",
  "smartrecruiters.com",
  "ashbyhq.com",
] as const;

export function normalize(value: string): string {
  return value.replace(/[İIı]/g, "i").replace(/[’‘]/g, "'").toLowerCase();
}

export function classifyEmail(
  subject: string,
  snippet: string,
  sender: string,
  folder: string,
  recipients = "",
): EmailClassification {
  const text = normalize(`${subject}\n${snippet}\n${sender}\n${recipients}`);
  const headline = normalize(`${subject}\n${snippet}`);
  const has = (patterns: string[]) => patterns.some((pattern) => text.includes(normalize(pattern)));
  const general = (evidence: string): EmailClassification => ({
    messageType: "general",
    confidence: 35,
    suggestedStatus: null,
    evidence,
  });
  const rejected: EmailClassification = {
    messageType: "rejected",
    confidence: 95,
    suggestedStatus: "rejected",
    evidence: "Olumsuz sonuç sinyali",
  };

  if (has([
    "daha önce yaptığın",
    "sana uygun olan",
    "uygun olan yeni ilan",
    "yayınlanan ilanları incelemeye",
    "şimdi başvur",
    "hemen başvur",
    "ilan önerisi",
    "ilan derledik",
    "teklifin için son şans",
    "son şans",
    "indirim",
    "kampanya",
    "ücretsiz deneme",
    "premium",
    "newsletter",
    "bülten",
    "seminer",
    "webinar",
    "fiyat",
    "satın alma",
    "promosyon",
  ])) {
    return general("İlan önerisi, kampanya veya reklam mesajı");
  }

  const title = normalize(subject);
  const sentGenericJobAd = folder === "sent"
    && ["iş ilanı", "job listing", "job ad"].some((item) => title.includes(normalize(item)))
    && !title.includes(normalize("başvur"))
    && !title.includes("application");
  if (sentGenericJobAd) return general("Gönderilen genel ilan/ilan notu");

  const applicationContext = has(["başvuru", "basvuru", "application", "candidate", "pozisyon", "position"]);
  const jobContext = applicationContext || has(["işe alım", "ise alim", "process", "süreç", "surec", "next round"]);
  if (jobContext && has([
    "not moving forward",
    "will not be moving forward",
    "başvurunuz değerlendirilmedi",
    "başvurunuzla ilerlemiyoruz",
    "olumlu sonuçlanmadı",
    "olumsuz değerlendirildi",
    "olumsuz sonuç",
  ])) {
    return rejected;
  }

  if (jobContext && (
    has(["mülakata davet", "mulakata davet", "interview invitation", "invite you to interview"])
    || (has(["mülakat", "mulakat", "interview"])
      && has(["davet", "bir sonraki aşama", "bir sonraki asama", "next round"]))
  )) {
    return {
      messageType: "interview",
      confidence: 96,
      suggestedStatus: "interview",
      evidence: "Mülakat/görüşme sinyali",
    };
  }

  if (applicationContext && has(["unfortunately"])) return rejected;
  if (has(["iş teklifi", "is teklifi", "offer"])
    && has(["pozisyon", "position", "başvuru", "basvuru", "işe alım", "ise alim", "candidate"])) {
    return {
      messageType: "offer",
      confidence: 96,
      suggestedStatus: "offer",
      evidence: "Teklif sinyali",
    };
  }
  if (jobContext && has(["belge", "document", "bilgi talep", "bilgilerinizi", "gerekli evrak"])) {
    return {
      messageType: "document_request",
      confidence: 90,
      suggestedStatus: "action_required",
      evidence: "Belge/bilgi talebi sinyali",
    };
  }
  if (has([
    "cv indirildi",
    "cv'niz indirildi",
    "cv has been downloaded",
    "cv was downloaded",
    "cv downloaded",
    "özgeçmiş indirildi",
    "özgeçmişiniz indirildi",
    "resume has been downloaded",
    "your resume was downloaded",
    "resume was downloaded",
    "resume downloaded",
    "downloaded your resume",
  ])) {
    return {
      messageType: "cv_downloaded",
      confidence: 94,
      suggestedStatus: "in_review",
      evidence: "CV/özgeçmişin indirildiği sinyali",
    };
  }
  const viewedContext = jobContext || has(["cv", "özgeçmiş", "resume", "profile"]);
  if (viewedContext && has([
    "görüntülendi", "goruntulendi", "viewed", "incelendi", "resume viewed", "profile viewed",
    "application was viewed", "your application viewed", "başvurunuz incelendi",
  ])) {
    return {
      messageType: "viewed",
      confidence: 88,
      suggestedStatus: "in_review",
      evidence: "Başvuru/CV görüntülenme sinyali",
    };
  }
  const applicationNotConfirmed = /application.{0,80}(?:not|never|unable to|could not|couldn't).{0,40}(?:submit|receive|send)|(?:not|never|unable to|could not|couldn't).{0,40}(?:submit|receive|send).{0,40}application|(?:başvurunuz|başvuru (?:formunuz|işleminiz|kaydınız)).{0,100}(?:gönderilmedi|iletilmedi|alınmadı|ulaşmadı|tamamlanmadı|kaydedilemedi)/u.test(headline);
  const explicitApplicationConfirmation = [
    /(?:başvurunuz|başvuru formunuz|başvuru işleminiz|başvuru kaydiniz|başvuru bilgileriniz).{0,160}(?:gönderildi|gönderilmiştir|iletildi|iletilmiştir|alindi|alinmistir|ulasti|ulasmistir|oluşturuldu|oluşturulmus?tur|kaydedildi|kaydedilmiştir|işleme alindi|değerlendirmeye alindi)/u,
    /(?:başvurunuz|başvuru işleminiz|başvuru kaydiniz).{0,40}(?:başariyla tamamlandi|tamamlandi|tamamlanmistir)/u,
    /\b(?:application received|application submitted)\b|\b(?:your application)\b.{0,160}\b(?:submitted|received|accepted|has been received|was received|successfully submitted)\b/u,
    /\bwe (?:have )?received your application\b|\bthank you for applying\b/u,
  ].some((pattern) => pattern.test(headline));
  if (jobContext && !applicationNotConfirmed && explicitApplicationConfirmation) {
    return {
      messageType: "application_received",
      confidence: 96,
      suggestedStatus: "applied",
      evidence: "Başvurunun gönderildiğini/alındığını doğrulayan ileti",
    };
  }
  if (jobContext && has(["değerlendirme", "degerlendirme", "in review", "application received"])) {
    return {
      messageType: "in_review",
      confidence: 84,
      suggestedStatus: "in_review",
      evidence: "Değerlendirme veya başvuru alındı sinyali",
    };
  }
  if (folder === "sent" && (headline.includes(normalize("başvur")) || headline.includes("application"))) {
    return {
      messageType: "application_received",
      confidence: 82,
      suggestedStatus: "applied",
      evidence: "Gönderilen başvuru yazışması sinyali",
    };
  }
  return general("Belirgin başvuru sinyali bulunamadı");
}

export function inferCompany(address: string): string | null {
  const email = address.match(/[A-Z0-9._%+-]+@([A-Z0-9.-]+\.[A-Z]{2,})/iu)?.[0];
  const domain = email?.split("@")[1]?.toLowerCase();
  if (!domain) return null;
  if (platformDomains.some((platform) => domain === platform || domain.endsWith(`.${platform}`))) return null;

  const labels = domain.split(".");
  const usesCountrySuffix = labels.length >= 3
    && labels.at(-1)?.length === 2
    && ["com", "co", "net", "org", "gov", "edu"].includes(labels.at(-2) ?? "");
  const companyIndex = labels.length - (usesCountrySuffix ? 3 : 2);
  const company = labels[companyIndex] || null;
  return company?.toLowerCase() === "ibb" ? "İBB" : company;
}

export function inferCompanyFromSubject(subject: string, snippet = ""): string | null {
  const text = `${subject}\n${snippet}`;
  const turkish = text.match(/başvurunuz\s+(.+?)\s+(?:şirketine|tarafından)/iu);
  if (turkish?.[1]) return turkish[1].trim();
  const english = text.match(/(?:application|applying)\s+(?:for.{1,80}?\s+)?(?:to|at)\s+([A-Z][\w&.' -]{1,60}?)(?:\s+(?:has been|was|is)\b|[,.!?;\n]|$)/iu);
  if (english?.[1]) return english[1].trim();
  const sent = subject.match(/^(.+?)\s+İş\s+Başvurusu/iu);
  return sent?.[1]?.trim() ?? null;
}

export function inferRole(subject: string, snippet = ""): string | null {
  const text = `${subject}\n${snippet}`;
  const patterns = [
    /^(.{2,80}?)\s+pozisyonu\s+başvurusu\b/imu,
    /^(.{2,80}?)\s+pozisyonu(?:na)?(?:\s+için)?\s+başvurunuz\b/imu,
    /\bbaşvurunuz\s+(.{2,80}?)\s+pozisyon(?:u|una)?\b/iu,
    /\b(?:pozisyon(?:\s+(?:adı|unvanı))?|başvurulan\s+pozisyon|ilan\s+adı|kadro\s+adı|başvurulan\s+kadro|(?:ü|u)nvan(?:ı)?|position(?:\s+title)?|job\s+title|role)\s*[:：]\s*([^.\n,;]{2,80})/iu,
    /\b(?:application|applying)\s+for\s+(?:the\s+)?(.{2,80}?)\s+(?:position|role)\b/iu,
    /\b(?:your\s+)?application\s+for\s+(?:the\s+)?(.{2,80}?)(?:\s+(?:at\s+|(?:has been|was|is)\s+(?:received|submitted|sent)\b)|[,.!?;\n]|$)/iu,
  ];
  for (const pattern of patterns) {
    const role = text.match(pattern)?.[1]?.trim().replace(/[\s,;:.!?-]+$/u, "");
    if (role) return role;
  }
  return null;
}
