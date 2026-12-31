import { readFileSync } from "node:fs";

/** Efterlignede tjenester til testene. Ingen test rammer nettet. */
export type Raekke = Record<string, any>;
export const svar = (data: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(data), { status, headers });
// Svarene er optaget på testkunde 487 den 22. december 2026.
export const optaget = JSON.parse(readFileSync("fixtures/minuba/svar.json", "utf8"));
const POSTKASSE = "/users/spuling%40hdjke.dk";
export const PDF = new TextEncoder().encode("%PDF-1.4");

/** Efterligner Minuba, som API'et opførte sig i testen: filtre på kunde og rekv.nr. ignoreres på ordrer, og der bladres med `start`. */
export class FalskMinuba {
  ordrer: Raekke[] = [];
  adresser: Raekke[] = [];
  filer: Raekke[] = [];
  brugere: Raekke[] = [];
  kunder: Raekke[] = [];
  kald: { metode: string; sti: string; p: URLSearchParams | FormData }[] = [];
  /** Kan overtage et kald. undefined = svar som normalt. */
  greb: (metode: string, sti: string) => Response | undefined = () => undefined;

  skrevet = (sti?: string) => this.kald.filter((k) => k.metode === "POST" && (!sti || k.sti === sti));

  fetch = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const sti = url.pathname.replace("/api/1/", "");
    const metode = init.method!;
    const p = metode === "GET" ? url.searchParams : (init.body as URLSearchParams | FormData);
    this.kald.push({ metode, sti, p });
    const overtaget = this.greb(metode, sti);
    if (overtaget) return overtaget;
    if (metode === "POST") return this.opret(sti, p);
    if (Number(p.get("limit")) > 1000) return svar(optaget.afvist);
    const [felt, alle] = this.vaelg(sti, p as URLSearchParams);
    const start = Number(p.get("start") ?? 0);
    return svar({ success: "true", totalCount: alle.length, [felt]: alle.slice(start, start + Number(p.get("limit") ?? 100)) });
  }) as unknown as typeof fetch;

  private vaelg(sti: string, p: URLSearchParams): [string, Raekke[]] {
    const id = p.get("id")?.toLowerCase();
    if (sti === "User") return ["users", this.brugere];
    if (sti === "Client") return ["clients", this.kunder];
    if (sti === "Address" && id) return ["addresses", this.adresser.filter((a) => a.id.toLowerCase() === id)];
    if (sti === "File") return ["file", this.filer.filter((f) => f.orderId === p.get("orderId"))];
    if (sti === "Address") return ["addresses", this.adresser.filter((a) => a.clientId?.toLowerCase() === p.get("clientId")?.toLowerCase())];
    if (id) return ["orders", this.ordrer.filter((o) => o.id.toLowerCase() === id)];
    const s = p.get("state");
    const navn: Record<string, string> = { orderDraft: "ORDER_DRAFT", completed: "COMPLETED", closed: "CLOSED", rejected: "REJECTED" };
    return ["orders", this.ordrer.filter((o) => (s ? o.state === navn[s] : !["CLOSED", "REJECTED"].includes(o.state)))];
  }

  private opret(sti: string, p: URLSearchParams | FormData): Response {
    const id = `NY-${sti}-${this.kald.length}`;
    const f = Object.fromEntries([...(p as FormData).entries()].filter(([, v]) => typeof v === "string"));
    if (sti === "Address") this.adresser.push({ ...f, id });
    if (sti === "Order") {
      const skabelon = optaget.ordre.orders[0];
      // Som i Minuba: kontaktadressen kopieres, og id'er kommer tilbage med store bogstaver.
      this.ordrer.push({ ...skabelon, reqno: "", theirref: "", ...f, id, clientId: String(f.clientId).toUpperCase(), contactAddressId: "KOPI", deliveryAddress: this.adresser.find((a) => a.id === f.deliveryAddressId), resources: p.getAll("userId").map((x) => ({ id: x })) });
    }
    if (sti === "File") {
      const fil = (p as FormData).get("file1") as File;
      // Som i Minuba: billeder komprimeres, så størrelsen er en anden end den, der blev sendt.
      this.filer.push({ id, name: f.name, orderId: f.orderId, size: fil.type.startsWith("image/") ? Math.ceil(fil.size / 2) : fil.size });
    }
    return svar({ success: "true", entityid: id });
  }
}

/** Efterligner de dele af Microsoft Graph, adapteren bruger. */
export class FalskGraph {
  mapper: Raekke[] = [
    { id: "IND", displayName: "Inbox" },
    { id: "BEH", displayName: "Behandlet" },
  ];
  mails: Raekke[] = [];
  kald: { metode: string; sti: string; url: URL; body: any; headers: Record<string, string> }[] = [];
  greb: (metode: string, sti: string) => Response | undefined = () => undefined;
  sideStoerrelse = 1000;

  aendringer = () => this.kald.filter((k) => k.metode !== "GET");

  fetch = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const sti = url.pathname.replace("/v1.0", "").replace(POSTKASSE, "");
    const metode = init.method!;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    this.kald.push({ metode, sti, url, body, headers: init.headers as Record<string, string> });
    return this.greb(metode, sti) ?? this.rute(metode, sti, url, body);
  }) as unknown as typeof fetch;

  private liste(url: URL, alle: Raekke[]): Response {
    const fra = Number(url.searchParams.get("$skip") ?? 0);
    const naeste = new URL(url);
    naeste.searchParams.set("$skip", String(fra + this.sideStoerrelse));
    return svar({ value: alle.slice(fra, fra + this.sideStoerrelse), ...(fra + this.sideStoerrelse < alle.length ? { "@odata.nextLink": naeste.href } : {}) });
  }

  private rute(metode: string, sti: string, url: URL, body: any): Response {
    if (sti === "/me/sendMail") return new Response(null, { status: 202 });
    if (sti === "/mailFolders") return this.liste(url, this.mapper);
    if (sti === "/mailFolders/inbox") return svar({ id: "IND" });
    let m = /^\/mailFolders\/([^/]+)\/messages$/.exec(sti);
    if (m) return this.liste(url, this.mails.filter((x) => x.parentFolderId === (m![1] === "inbox" ? "IND" : m![1])));
    if (sti === "/messages") {
      const noegle = /^internetMessageId eq '(.*)'$/.exec(url.searchParams.get("$filter")!)![1]!.replace(/''/g, "'");
      return this.liste(url, this.mails.filter((x) => x.internetMessageId === noegle));
    }
    m = /^\/messages\/([^/]+)(.*)$/.exec(sti);
    const mail = this.mails.find((x) => x.id === decodeURIComponent(m?.[1] ?? ""));
    if (!m || !mail) return svar({ error: { code: "ErrorItemNotFound", message: "hemmeligt indhold" } }, 404);
    if (metode === "PATCH") return svar(Object.assign(mail, body));
    if (m[2] === "/move") {
      // Som i Exchange: mailen får et nyt id i den nye mappe.
      Object.assign(mail, { id: `${mail.id}-flyttet`, parentFolderId: body.destinationId });
      return svar(mail, 201);
    }
    if (m[2] === "/attachments") return this.liste(url, mail.bilag.map(({ indhold: _, ...v }: Raekke) => v));
    const bilag = mail.bilag.find((v: Raekke) => m![2] === `/attachments/${v.id}/$value`);
    return new Response(bilag.indhold);
  }
}

let nr = 0;
export const bilag = (v: Raekke = {}): Raekke => ({
  "@odata.type": "#microsoft.graph.fileAttachment",
  id: `V${++nr}`,
  name: "rekvisition.pdf",
  contentType: "application/pdf",
  size: 50_000,
  isInline: false,
  indhold: PDF,
  ...v,
});
export const mail = (m: Raekke = {}): Raekke => ({
  id: `M${++nr}`,
  internetMessageId: `<${nr}@example.com>`,
  subject: "Emne",
  from: { emailAddress: { name: "Navn", address: "x@abodense.dk" } },
  receivedDateTime: "2026-12-22T09:00:00Z",
  isRead: false,
  body: { contentType: "text", content: "Tekst" },
  parentFolderId: "IND",
  bilag: [],
  ...m,
});
