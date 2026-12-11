/** Guess a vendor's website from its email domain (a starting point; free mail domains are skipped). */
const FREE_MAIL = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.com.cn", "yahoo.com.tw", "hotmail.com", "outlook.com", "live.com", "msn.com",
  "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "qq.com", "foxmail.com", "163.com", "126.com", "yeah.net",
  "sina.com", "sina.cn", "sohu.com", "aliyun.com", "139.com", "189.cn", "21cn.com", "tom.com", "naver.com", "hanmail.net", "gmx.com", "mail.com",
]);

/** All email addresses in a cell (it may hold several, separated by commas, spaces or new lines). */
export function emailsIn(raw: unknown): string[] {
  return String(raw ?? "").match(/[^\s,;<>()"']+@[^\s,;<>()"']+\.[a-z]{2,}/gi)?.map((e) => e.toLowerCase()) ?? [];
}

export function websiteFromEmail(raw: unknown): string | null {
  for (const email of emailsIn(raw)) {
    const domain = email.split("@")[1]?.replace(/^mail\./, "");
    if (domain && !FREE_MAIL.has(domain)) return `https://${domain}`;
  }
  return null;
}
