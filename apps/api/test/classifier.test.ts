import { describe, expect, it } from "vitest";
import { classifyEmail, inferCompany, inferCompanyFromSubject, inferRole } from "../src/classifier";

const type = (subject: string, snippet = "", folder = "inbox") =>
  classifyEmail(subject, snippet, "ik@acme.com", folder).messageType;

describe("classifyEmail", () => {
  it.each([
    ["Interview Invitation - Frontend position", ""],
    ["INTERVIEW INVITATION", "Your application for the position"],
    ["MÜLAKATA DAVET", "Başvurunuz için"],
  ])("detects interview: %s", (subject, snippet) => {
    expect(type(subject, snippet)).toBe("interview");
  });

  it.each([
    ["Başvurunuz hakkında", "Üzülerek olumlu sonuçlanmadığını bildiririz."],
    ["Başvurunuz hakkında", "Olumsuz değerlendirildi."],
    ["Application update", "We will not be moving forward with your application"],
    ["Your application", "Unfortunately we chose another candidate"],
  ])("detects rejection: %s / %s", (subject, snippet) => {
    expect(type(subject, snippet)).toBe("rejected");
  });

  it("does not mistake an interview change mentioning unfortunately for rejection", () => {
    expect(type("Interview invitation", "Unfortunately the slot moved, your application is fine")).toBe("interview");
  });

  it("ignores advertising and webinar mail", () => {
    expect(type("Webinar cancelled", "Unfortunately the webinar is cancelled")).toBe("general");
    expect(type("Premium indirim", "Başvurularında öne çık")).toBe("general");
  });

  it("detects a sent application", () => {
    expect(type("Başvuru - Frontend", "CV ektedir", "sent")).toBe("application_received");
  });

  it("recognizes an explicit application confirmation at high confidence", () => {
    const result = classifyEmail(
      "Başvurunuz Takımca şirketine gönderildi",
      "Senior Frontend Developer pozisyonu için başvurunuz alındı.",
      "LinkedIn <jobs-noreply@linkedin.com>",
      "inbox",
    );
    expect(result).toMatchObject({ messageType: "application_received", confidence: 96, suggestedStatus: "applied" });
  });

  it.each([
    ["Başvuru durumunuz", "Başvurunuz görüntülendi."],
    ["Application update", "Your application was viewed by the hiring team."],
    ["Recruiting update", "Your CV has been downloaded."],
    ["İşe alım süreci", "Özgeçmişiniz indirildi."],
  ])("detects an employer-side application development: %s", (subject, body) => {
    expect(type(subject, body)).toMatch(/^(viewed|cv_downloaded)$/u);
  });

  it("does not treat a failed submission as a confirmed application", () => {
    expect(type("Your application was not submitted for the Frontend Engineer position"))
      .not.toBe("application_received");
  });

  it("recognizes a Turkish public-sector confirmation but not an open application notice", () => {
    const confirmation = classifyEmail(
      "Başvuru işleminiz tamamlandı",
      "Başvuru kaydınız başarıyla oluşturulmuştur. Kadro adı: Bilgisayar Mühendisi",
      "İBB <ik@personel.ibb.gov.tr>",
      "inbox",
    );
    expect(confirmation).toMatchObject({ messageType: "application_received", confidence: 96 });
    expect(type("İBB personel alımı", "Başvurular 15 Ocak'a kadar alınacaktır."))
      .not.toBe("application_received");
  });
});

describe("inferCompany", () => {
  it.each([
    ["x@mail.sirket.com.tr", "sirket"],
    ["İK <hr@careers.acme.com>", "acme"],
    ["x@acme.io", "acme"],
    ["x@us.greenhouse-mail.io", null],
    ["x@linkedin.com", null],
    ["ik@personel.ibb.gov.tr", "İBB"],
  ])("%s -> %s", (address, company) => {
    expect(inferCompany(address)).toBe(company);
  });

  it("extracts company and role from a confirmation subject and snippet", () => {
    expect(inferCompanyFromSubject("Başvurunuz Takımca şirketine gönderildi")).toBe("Takımca");
    expect(inferRole("", "Senior Frontend Developer pozisyonu için başvurunuz alındı."))
      .toBe("Senior Frontend Developer");
  });

  it("extracts an English role and company from application confirmation text", () => {
    const snippet = "Thank you for applying for the Senior Backend Engineer position at Acme.";
    expect(inferRole("Your application has been received", snippet)).toBe("Senior Backend Engineer");
    expect(inferCompanyFromSubject("", snippet)).toBe("Acme");
    const concise = "Your application for Senior Backend Engineer at Acme has been received.";
    expect(inferRole(concise)).toBe("Senior Backend Engineer");
    expect(inferCompanyFromSubject(concise)).toBe("Acme");
  });

  it("extracts a public-sector role named as a position or cadre", () => {
    expect(inferRole("", "Kadro adı: Bilgisayar Mühendisi")).toBe("Bilgisayar Mühendisi");
  });
});
