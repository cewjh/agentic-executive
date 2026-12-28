# 2026 Agentic Feature Araştırma & Değerlendirme Havuzu

> **Status:** `Exploratory Research — Non-Binding`  
> **Araştırma Tarihi:** `2026-12-28`  
> **Bağlam:** Bu doküman **kesinleşmiş bir implementasyon planı değildir** (`docs/plans/active/` altında değildir). Buradaki 12 başlık, farklı session'larda tek tek değerlendirilmek, güncelliği web search ile tekrar doğrulanmak, detaylı tasarım/trade-off tartışmalarından geçirilmek ve yalnızca onaylananların `docs/plans/active/<slug>.md` olarak planlanması için toplanmış bağlayıcı olmayan bir keşif havuzudur.
>
> **Referans Dokümanlar:** [`NOW.md`](../NOW.md) · [`ARCHITECTURE.md`](../ARCHITECTURE.md) · [`DESIGN.md`](../DESIGN.md) · [`INVARIANTS.md`](../INVARIANTS.md)

---

## 1. Yeni Session'larda Bu Dokümanla Nasıl Çalışılır? (Zorunlu Güncel Web Search Protokolü)

Bu doküman gelecekteki bir session'da referans gösterildiğinde ve aşağıdaki feature'lardan herhangi birinin konusu açıldığında, **ajanın aşağıdaki 3 adımı sırasıyla uygulaması zorunludur:**

1. **Mevcut Repo Durumunu Kontrol Et:**
   - Önce [`package.json`](../../package.json), [`NOW.md`](../NOW.md), [`ARCHITECTURE.md`](../ARCHITECTURE.md) ve [`INVARIANTS.md`](../INVARIANTS.md) dosyalarını oku.
   - Bu dokümanın yazıldığı tarih (`2026-12-28`) itibarıyla bağımlılık sürümleri, mevcut tool sayısı, kotalar veya aktif özellikler değişmiş olabilir.
2. **Zorunlu Güncel Web Search Yap (Eski Bilgiye veya Bu Dosyadaki Sürümlere Körlemesine Güvenme):**
   - Konusu açılan feature hakkında tasarım ya da kod önerisi sunmadan **önce** güncel kaynaklardan web search ile şu 3 başlığı araştır:
     - **Güncel best practice'ler, UX ve güvenlik standartları:** Sektörde yeni yerleşen pattern'ler, bilinen antipattern'ler ve üretim ortamı dersleri.
     - **Güncel teknolojiler, SDK sürümleri, protokoller ve modeller:** Cloudflare Agents SDK, Workers AI ses/LLM modelleri, MCP spesifikasyonu, Vercel AI SDK, `@json-render` vb. alanlardaki yeni sürümler, breaking change'ler veya deprecation'lar.
     - **Bizim stack & Invariant uyumluluğu:** Seçilen yaklaşımın aktif `package.json` sürümleriyle (`agents`, `@cloudflare/ai-chat`, `ai` v7, `zod` v4, `react` 19, `hono`, `@inlang/paraglide-js` v3, `@langfuse/*` v6), Cloudflare Workers V8 isolate sınırlarıyla (Node.js-only API yasağı, DO/Workflows'ta `AsyncLocalStorage` yasağı, Static Assets `run_worker_first` kuralı, 10ms Free CPU & Free Tier kotaları) ve [`INVARIANTS.md`](../INVARIANTS.md) + [`ARCHITECTURE.md`](../ARCHITECTURE.md) Bölüm 7 (*Ruled Out*) ile çakışıp çakışmadığını doğrula.
   - Her feature kartının altındaki *"Konusu Açıldığında Yapılacak Güncel Web Search Kontrol Listesi"* bölümünü başlangıç noktası olarak kullan ve gerektiğinde yeni sorgularla genişlet.
3. **Detaylı Tasarım & Trade-Off Tartışması Yap, Sonra Özet Plan + WHY Sun:**
   - Doğrudan kod yazmaya veya kilitli bir plan çıkarmaya başlama.
   - Önce web search bulgularını ve mevcut repo ile uyumluluk/risk analizini paylaş; ardından kullanıcıyla **edge case'ler, UX akışı, kapsam sınırları, güvenlik/HITL ve kota etkileri** üzerine detaylı tartışarak kararları netleştir.
   - Tartışma olgunlaştığında kısa **Özet Plan + WHY** önerisini sun; yalnızca kullanıcı onayladığında `AGENTS.md` Bölüm 3 protokolüne uygun olarak `docs/plans/active/<slug>.md` oluştur.

---

## 2. Mevcut Sistemde Zaten Tamamlanmış 2026 Yetenekleri (Baseline)

Aşağıdaki yetenekler Plans `003`–`010` + Bulk Member Removal kapsamında zaten canlıda olduğu için yeni session'larda **tekrar icat edilmemelidir**:

- **Structured-Hybrid Chat & GenUI:** Level-1 Tool-Bound Static GenUI kartları, Zod v4 şema zorunlu read-only `render_ui` aracı (`@json-render/react@0.24.0`), `ActivityTracePill` ve On-Demand Right Split Pane (`Layout A`).
- **Deterministic 4-Tier HITL & Bulk Approvals:** Server-side zorlanan Tier 0–3 risk politikası, sticky instant Tier-3 `BulkApprovalBar`, atomik `workspace_bulk_create_members` & `workspace_bulk_remove_members` (2-sorgulu preview + fail-closed kart, toplam `15` araç), heterojen `workspace_bulk_update_tasks`, Tier-1 `[Undo]` ve Tier-3 dry-run blast-radius önizlemesi.
- **Multimodal Pipeline & R2 Depolama:** `Observe → Extract → Preview/Verify → Commit` akışı, ham ikililerin R2'de tutulması (`workspaces/` için 96h lifecycle rule) ve multi-turn base64 hijyeni.
- **Dual Vectorize v2 & Mem0-v3 Tarzı Bellek Uzlaşması:** `@cf/google/embeddinggemma-2` (`768d`) kilitli iki ayrı indeks (`kb-docs`, `kb-memories`) + D1 FTS5 (BM25) RRF + zero-zombie D1 hydration + 4 adımlı conflict detection (`NOOP` / `ADD` / `SUPERSEDE` / `CONFLICT`).
- **Async Workflows & SSE:** Cloudflare Workflows + `env.AI.toMarkdown()` + `WorkflowInstance.subscribe()` gerçek zamanlı SSE ilerleme yayını ve `kb_documents.summary` asenkron özetleyici.
- **Agent Runtime & Model Routing:** `AIChatAgent` Durable Object (`agents@0.37.1`, `@cloudflare/ai-chat@0.13.0`), `createAI` + AI Gateway (`gemini-3.5-flash-lite` primary, `@cf/google/gemma-4-26b-a4b-it` ZDR fallback).
- **Observability, Evals, İzolasyon & i18n/UI:** Langfuse JS v6 OTel (`BasicTracerProvider` + `langfuse-lite`), golden + paired adversarial security evals (`30/30`), Playwright + `axe-core`, izole demo workspace (`__Host-ae_ws`, rate limit/kota, 96h reaper), TR/EN Paraglide v3 zero-reload (`406` anahtar), Nordic Slate / Obsidian Command OKLCH tasarım sistemi.

---

## 3. Aday Feature Detaylı Değerlendirme Kartları

Kartlar 3 stratejik tema altında gruplanmıştır:
- **Tema A (`F-01` – `F-03`, `F-12`):** Proaktif & Genişletilebilir Agentic OS
- **Tema B (`F-04` – `F-07`):** Güven, Şeffaflık & Enterprise Yönetişim UX
- **Tema C (`F-08` – `F-11`):** Multimodal, Hafıza Evrimi & İleri Analitik

---

### Tema A: Proaktif & Genişletilebilir Agentic OS

#### F-01 — Ambient Agents & Agent Inbox (Proaktif Sabah Brifingi & Triage Kuyruğu)

- **Durum:** `[ ] İncelenecek` | `[ ] Planlanacak` | `[ ] Pas Geçildi`
- **2026 Pazar Trendi & Referans Ürünler:**
  - Sektör, "kullanıcı prompt yazsın, ajan cevap versin" reaktif chat modelinden **proaktif/arka planda çalışan ambient agent** ve **Agent Inbox** modeline geçti (**ChatGPT Pulse**, **LangChain Ambient Agents / Agent Inbox**, **Notion 3.0**, **Linear Agents**, **Lindy**).
  - Arka plan işleri, bekleyen onaylar ve çakışma kararları uzun chat geçmişi içinde kaybolmak yerine e-posta/triyaj mantığıyla tek bir önceliklendirilmiş kuyrukta toplanır.
- **Kullanıcı / Demo Senaryosu:**
  - Sol rayda (rail) badge'li bir **"Inbox / Briefings"** yüzeyi.
  - Sabah brifingi (Pulse tarzı): Geciken P0 görevleri, kapasitesi `%100` üstüne çıkan ekip üyelerini, bekleyen `kb_memories` çakışmalarını ve arka plan ingestion/workflow sonuçlarını tek bir taranabilir özet kartta hazırlar.
  - Kullanıcı kart üzerinden 1 tıkla görev atar, çakışmayı çözer veya brifingi chat thread'inde derinleştirir.
  - *(Kapsam sınırı: `F-01` yalnızca **salt okuma / read-only** brifing ve özetleri kapsar; zamanı geldiğinde gerçek veri yazan/mutating tool çalıştıran aksiyonlar ve rutinler ortak altyapı üzerinde ama ayrı UX ve güvenlik modeliyle **`F-12`** kartında ele alınır.)*
- **Bizim Stack'e Teknik Uyum:**
  - `AIChatAgent` Durable Object üzerindeki native **Alarms / `this.schedule()`** veya **Cloudflare Workflows** (zamanlanmış veya olay-tetikli üretim).
  - Mevcut deterministik `src/shared/` overdue/workload hesapları (Invariant #16) doğrudan özet besler; LLM'in sayı uydurması gerekmez.
  - Mevcut Tier-2/3 HITL ve `CONFLICT` kartları Inbox öğesi olarak yeniden kullanılabilir.
- **Invariant, Kota & Risk Kontrolü:**
  - **Free Tier kota riski:** Boşta duran yüzlerce demo workspace'te otomatik alarm/cron çalıştırmak D1 okuma/yazma ve Workers AI `10,000 Neurons/day` kotasını hızla tüketebilir. Demo modunda *aktif/son X saat içinde kullanılan* workspace ile sınırlama veya **"Brifingi Şimdi Oluştur" (on-demand + simüle trigger)** yaklaşımı değerlendirilmelidir.
  - **Invariant #14:** DO Alarms ve Workflows içinde `AsyncLocalStorage` kullanılamaz; `locale` açıkça kaydedilip `{ locale }` olarak geçilmeli, Inbox kayıtları dil-bağımsız `{ code, params }` saklanmalıdır.
  - **Invariant #10:** Yeni `agent_inbox_items` tablosu gerekiyorsa `(workspace_id, status, created_at)` indeksli ve expand-contract migration olmalı.
  - **Invariant #15:** Yeni bildirim pill'leri/badge'ler `aria-live="polite"`, `>= 12px` taban font, Phosphor ikon ve TR/EN uyumlu metin kullanmalı.
- **Efor / Etki & "Ne Zaman Yap / Ne Zaman Pas Geç?":**
  - **Efor:** Orta | **Etki:** Çok Yüksek (ürünü "chatbot"tan "gerçek executive asistan"a sıçratan en güçlü fark).
  - **Ne zaman yap:** Demo/ürün hikayesini reaktif sohbetten proaktif yönetim asistanına taşımak istediğimizde.
  - **Ne zaman pas geç:** Tek seferlik anonim demo ziyaretçilerinin çoğu zaten zamanlanmış sabah brifingini beklemeyecekse; önce on-demand briefing kartıyla doğrulama daha düşük maliyetli olabilir.
- **Konusu Açıldığında Yapılacak Güncel Web Search Kontrol Listesi:**
  - [ ] Cloudflare Agents SDK `this.schedule()` / DO Alarms API değişiklikleri ve hibernation etkileşimleri.
  - [ ] LangChain Agent Inbox / ChatGPT Pulse / Notion 3.0'da çıkan güncel UX pattern'leri (bildirim yorgunluğunu önleme, önceliklendirme, snooze/dismiss).
  - [ ] Cloudflare Workflows v2 eşzamanlılık/kota ve Cron Trigger fiyatlandırmasının güncel durumu.
  - **Örnek Sorgular:**
    - `"Cloudflare Agents SDK schedule alarms hibernation best practices 2026 2027"`
    - `"ambient agent inbox UX pattern notification fatigue triage queue"`
    - `"ChatGPT Pulse Notion AI proactive briefing UX lessons"`

---

#### F-02 — External MCP Client + MCP Elicitation (Marketplace'i Gerçek Ekosisteme Açmak)

- **Durum:** `[ ] İncelenecek` | `[ ] Planlanacak` | `[ ] Pas Geçildi`
- **2026 Pazar Trendi & Referans Ürünler:**
  - **Model Context Protocol (MCP)** — özellikle Streamable HTTP (`/mcp`), OAuth ve **MCP Elicitation** — agentic araçların fiili bağlantı standardı haline geldi (Claude, Cursor, VS Code, Cloudflare API MCP server).
  - Kullanıcılar kapalı 3 yerleşik plugin yerine kendi Linear, GitHub, Notion, Slack veya kurum içi MCP sunucusunu Marketplace'ten bağlamak istiyor.
- **Kullanıcı / Demo Senaryosu:**
  - Marketplace'te **"Add Custom MCP Server"** akışı: Sunucu URL'si + kimlik doğrulama (Bearer/OAuth) → sunucudaki tool listesini önizleme → hangi tool'ların aktif olacağını seçme → sohbet içinde çağırabilme.
  - Bir harici MCP sunucusu ek bilgi istediğinde (**MCP Elicitation**), chat içinde yapısal bir onay/form kartı açılır ve DO uyku moduna geçse bile durum korunur.
- **Bizim Stack'e Teknik Uyum:**
  - [`ARCHITECTURE.md`](../ARCHITECTURE.md) Bölüm 2.3 ve 7'de *iç MCP mesh* Day 1 için reddedilmiş olsa da, **harici MCP client köprüsü** (`agents` SDK ile) ilerisi için açıkça kapısı aralık bırakılmış bir yetenektir.
  - `agents@0.37.1` Cloudflare Agents SDK native MCP Client, Streamable HTTP ve durable MCP Elicitation desteği sunar (sürüm/API güncelliği açıldığında kontrol edilmeli).
- **Invariant, Kota & Risk Kontrolü:**
  - **Güvenlik / SSRF:** Kullanıcının girdiği keyfi URL'lere Worker'dan istek atmak SSRF riski taşır; protokol (`https://`), private IP engeli ve timeout/payload limitleri zorunlu olmalıdır.
  - **Invariant #7 (HITL):** Harici/güvenilmeyen MCP araçlarının tanımları (tool descriptions) **indirect prompt injection** taşıyabilir; varsayılan olarak en az Tier-2 (onaylı) çalıştırılmalı, read-only işareti bile tek başına körlemesine güvenilmemelidir.
  - **Context/Token şişmesi:** Büyük MCP sunucuları onlarca şema ekleyerek token kotasını patlatır (ör. Cloudflare'in "search-and-execute" yaklaşımı gibi tool sayısı limiti veya dinamik seçim gerekir).
  - **Demo izolasyonu:** Bağlı MCP kimlik bilgileri `__Host-ae_ws` bazlı izole saklanmalı, 96h reaper ile silinmeli ve log/Langfuse trace'lerine secret sızdırılmamalıdır.
- **Efor / Etki & "Ne Zaman Yap / Ne Zaman Pas Geç?":**
  - **Efor:** Orta–Yüksek | **Etki:** Çok Yüksek (gerçek ekosistem ve genişletilebilirlik).
  - **Ne zaman yap:** Marketplace'in "gerçekten üçüncü parti araç bağlayabilen" bir platform olduğunu göstermek istediğimizde.
  - **Ne zaman pas geç:** Sadece kamuya açık demo modunda kalacaksak ve kullanıcıların bağlayacağı hazır bir örnek MCP endpoint'imiz yoksa (token/SSRF riski getirir).
- **Konusu Açıldığında Yapılacak Güncel Web Search Kontrol Listesi:**
  - [ ] Güncel MCP spesifikasyonu sürümü (Streamable HTTP, OAuth 2.1, Elicitation, MCP Apps UI primitive'leri).
  - [ ] `@cloudflare/agents` güncel sürümündeki MCP Client ve `elicitation` API'si + known issues.
  - [ ] Workers üzerinde çok kiracılı MCP client güvenliği (SSRF, indirect prompt injection, tool poisoning, credential encryption).
  - **Örnek Sorgular:**
    - `"Cloudflare Agents SDK MCP client elicitation Streamable HTTP"`
    - `"MCP specification latest OAuth elicitation MCP Apps UI"`
    - `"MCP client security SSRF tool poisoning prompt injection mitigations"`

---

#### F-03 — Editable Executive Artifacts (Sağ Split Pane Co-Editing + Diff + KB'ye Kaydet)

- **Durum:** `[ ] İncelenecek` | `[ ] Planlanacak` | `[ ] Pas Geçildi`
- **2026 Pazar Trendi & Referans Ürünler:**
  - **Claude Artifacts / Docs**, **ChatGPT Canvas** ve **Notion 3.0** ile ağır çıktılar chat balonundan koptu: *"Chat yön verir, yan panelde ürün ortaklaşa düzenlenir."*
  - Doğrudan elle düzenleme + ajanla iteratif revizyon + versiyon diff'i kullanıcı kontrolünü dramatik biçimde artırır.
- **Kullanıcı / Demo Senaryosu:**
  - Kullanıcı *"Yönetim kurulu için Q1 risk özeti taslağı hazırla"* dediğinde, uzun metin chat'i boğmak yerine mevcut **Right Split Pane**'de `v1` Artifact olarak açılır.
  - Kullanıcı bir paragrafı eliyle düzenleyip *"Tonunu daha kısa yap ve finans riskini üste taşı"* dediğinde ajan yalnızca ilgili yerleri günceller (`v1 ↔ v2` diff görünümü).
  - Tek tıkla **"Markdown İndir"** veya **"Knowledge Hub'a Doküman Olarak Kaydet"** (`KnowledgeIngestWorkflow` tetikleyerek).
- **Bizim Stack'e Teknik Uyum:**
  - [`DESIGN.md`](../DESIGN.md) `Layout A` içinde **On-Demand Right Split Pane (`440px` / `Expand Full`)** zaten hazır!
  - Artifact versiyonları D1 metadata + büyük metinler için R2 (veya kısa metinlerde D1) ile tutulabilir; `streamdown` zaten yüklü.
  - Mevcut `/api/kb` ingestion hattına doğrudan bağlanarak üretilen taslağı kurumsal bilgiye dönüştürür.
- **Invariant, Kota & Risk Kontrolü:**
  - **Güvenlik / XSS:** İlk aşamada **keyfi JS/HTML çalıştıran sandboxed iframe yerine** yapısal Markdown / güvenli katalog bloklarıyla sınırla (Google A2UI reddedildiği gibi `ARCHITECTURE.md` Bölüm 7 çizgisini koru).
  - **No Layout Drift:** Level-1 HITL onay kartları ve Workspace/KB denetçileriyle çatışmamalı; Split Pane modları net ayrılmalı.
  - **Invariant #15:** TR/EN diff ve editörde `Geist` / `Geist Mono`, `no-common-ligatures`, `text-transform: uppercase` yasağı korunmalı.
- **Efor / Etki & "Ne Zaman Yap / Ne Zaman Pas Geç?":**
  - **Efor:** Orta | **Etki:** Yüksek (özellikle executive rapor, toplantı notu ve politika taslağı senaryolarında).
  - **Ne zaman yap:** Uzun çıktıları chat içinden çıkarıp gerçek bir çalışma yüzeyine taşımak istediğimizde.
  - **Ne zaman pas geç:** Ürün odağı ağırlıklı olarak görev/ekip/KB CRUD operasyonlarında kalacaksa ve uzun belge üretimi ana senaryo değilse.
- **Konusu Açıldığında Yapılacak Güncel Web Search Kontrol Listesi:**
  - [ ] Claude Docs / OpenAI Canvas benzeri AI co-editing UX'te en iyi diff, patch/partial-update ve undo pratikleri.
  - [ ] React 19 + Tailwind v4 uyumlu hafif Markdown/block editor ve inline diff kütüphaneleri (bundle boyutu & Workers/Vite uyumu).
  - [ ] LLM'lerin uzun dokümanda *tam yeniden yazım* yerine *targeted patch/diff* üretme güvenilirliği (`apply_patch` / search-replace tool).
  - **Örnek Sorgular:**
    - `"AI canvas artifact co-editing UX diff versioning best practices"`
    - `"LLM partial document edit search replace vs full rewrite accuracy"`
    - `"lightweight React 19 markdown editor diff viewer bundle size"`

---

#### F-12 — Scheduled Autonomous Actions & Routines (Tek Seferlik & Tekrarlayan Otonom Tool İşleri)

- **Durum:** `[ ] İncelenecek` | `[ ] Planlanacak` | `[ ] Pas Geçildi`
- **2026 Pazar Trendi & Referans Ürünler:**
  - **ChatGPT Scheduled Tasks**, **Claude Routines** ve **Lindy** ile ajanlar sadece zamanı gelince özet yazan okuyucular olmaktan çıkıp belirlenen zamanda **gerçek araçları (task oluşturma, aday/üye ekleme, görev yeniden atama vb.)** çalıştıran arka plan çalışanlarına dönüştü.
  - 2026 UX/güvenlik literatürünün temel uyarısı: **pasif okuma brifingleri (`F-01`)** ile **veri değiştiren zamanlanmış işleri (`F-12`)** aynı listede ve aynı izin modelinde birleştirmek güven kaybına yol açar; kullanıcı sessiz mutasyonları gözden kaçırabilir veya zararsız özetlere korkuyla yaklaşır.
- **Kullanıcı / Demo Senaryosu (2 Ayrı Mod — Sıfır Çift Çalıştırma):**
  1. **Tek Seferlik Zamanlanmış Aksiyon (One-Shot Delayed Action):** *"Yarın sabah 09:00'da 'Müşteri demosu hazırla' task'ını açıp Mert'e ata"* veya *"Cuma 14:00'te şu adayı ekle"*.
     - Ajan o an veritabanına **hiçbir şey yazmaz**; chat içinde kompakt bir **Scheduled Action Preview** kartı gösterir (işlem, parametreler, açık tarih/saat + timezone).
     - Kullanıcı onayladığında kuyruğa alınır ve zamanı gelince **tam 1 kez** çalışır (öncesinde listeden düzenleme, iptal veya *"şimdi çalıştır"* seçeneği vardır).
  2. **Tekrarlayan Akıllı Rutin (Recurring Autonomous Routine):** *"Her Pazartesi 09:00'da geciken P0 görevleri kontrol et ve kurallara göre aksiyon al"*.
     - Kurulum sırasında gerçek kayıt oluşturmaz; önce **Dry-Run (Simülasyon)** ile *"şu an çalışsaydı şu aksiyonları alacaktı (henüz hiçbir şey yazılmadı)"* önizlemesi sunar, onay sonrası zamanlanır.
- **Mimari Karar (`F-01` ile İlişki):**
  - **Altyapıda ortak:** İki özellik de aynı `AIChatAgent` zamanlama + `AgentWorkflow` dayanıklı yürütme motorunu paylaşır (iki ayrı scheduler yazılmaz).
  - **UX ve güvenlikte kesinlikle ayrı:** `F-01` = Read-Only *Inbox / Bülten* metaforu (sıfır yazma izni); `F-12` = *Control Panel / CI Pipeline* metaforu (açık tool allowlist, durum çipleri `Active` / `Pending Approval` / `Auto-Paused`, 1-tık Pause / Kill Switch, çalışma geçmişi + diff + `[Rollback]`).
- **Bizim Stack'e Teknik Uyum:**
  - `agents@0.37.1` üzerindeki `this.schedule(date | cron, method)` ve `scheduleEvery()` (DO SQLite + DO Alarms; restart ve hibernation'da kaybolmaz).
  - **`AgentWorkflow`** (`agents/workflows` / Cloudflare Workflows): `step.do()` memoization, otomatik retry ve HITL onayında duraklama/devam etme.
  - D1: `scheduled_routines`, `routine_runs` ve **`idempotency_key UNIQUE`** dedup tablosu/kolonu; mevcut `Agent Inbox` (`F-01`) ve `Audit Log` (`F-06`) ile doğrudan entegrasyon.
- **Invariant, Kota & Risk Kontrolü:**
  - **Idempotency (Kritik):** Cloudflare ağ/timeout retry'larında aynı task veya adayın 2 kez oluşturulmasını önlemek için `routine_id + scheduled_window + step_hash` tabanlı deterministik idempotency key ve D1 `UNIQUE` kısıtı zorunludur.
  - **Invariant #7 (Least-Privilege & Prompt Injection):** Arka planda insan yokken çalışan ajan indirect prompt injection'a en açık hedeftir. Her zamanlanmış iş açık bir **tool allowlist** + çalışma başı üst limit (ör. max `5` yazma, silme yasak) ile sunucu kodunda kilitlenmeli; arka planda Tier-2/3 veya eşik aşımı oluşursa **asla sessizce uygulanmamalı** — tam payload hash'ine bağlı, TTL'li (`24–48 saat`) bir onay kartı olarak Inbox'a düşmelidir.
  - **Circuit Breaker:** Her run için sert max step / tool call / timeout tavanı; ardışık `2–3` hata veya politika ihlalinde otomatik `Auto-Paused (Tripped)` durumu + 1-tık Kill Switch.
  - **Timezone & Invariant #14:** Her zamanlama açık IANA timezone (`Europe/Istanbul`, `UTC` vb.) ve explicit `{ locale }` ile kaydedilmeli (DO Alarms/Workflows içinde `AsyncLocalStorage` yok); run logları dil-bağımsız `{ code, params }` saklanmalı.
  - **Demo & Free Tier Koruması:** Demo workspace başına max `2–3` aktif rutin, pasif demo workspace'lerde auto-pause ve beklemeden test için 1-tık **"Run Now (Dry-Run / Test)"** butonu; D1 `(workspace_id, next_run_at)` indeksi (Invariant #10).
- **Efor / Etki & "Ne Zaman Yap / Ne Zaman Pas Geç?":**
  - **Efor:** Orta (One-Shot Delayed Actions) / Orta–Yüksek (Recurring Routines + Circuit Breaker + Approval Binding) | **Etki:** Çok Yüksek.
  - **Ne zaman yap:** Önce `F-01` (read-only briefing + Inbox) ve `F-06` (Audit Log) oturduktan sonra Faz 2 olarak — veya yalnızca *One-Shot Delayed Actions* ("yarın sabah şunu yap") bağımsız bir MVP olarak daha erken alınabilir.
  - **Ne zaman pas geç:** Tek seferlik demo ziyaretçilerinin çoğu zamanlanmış işin tetiklenme saatini beklemeyecekse; en azından *"Run Now (Test)"* ve net demo senaryosu olmadan eklenmemelidir.
- **Konusu Açıldığında Yapılacak Güncel Web Search Kontrol Listesi:**
  - [ ] Cloudflare Agents SDK `this.schedule()` / `scheduleEvery()` ve `AgentWorkflow` güncel API, hibernation ve hata/retry davranışları.
  - [ ] Unattended mutating AI agents için güncel güvenlik standartları (idempotency keys, cryptographic payload-hash approval binding, TTL expiry, circuit breaker ve prompt-injection izolasyonu).
  - [ ] One-shot delayed actions vs recurring automations ayrımında güncel UX pattern'leri (ChatGPT Tasks, Claude Routines, Lindy) ve timezone/cancel/undo ergonomisi.
  - **Örnek Sorgular:**
    - `"Cloudflare Agents SDK scheduleEvery AgentWorkflow durable execution cron 2026 2027"`
    - `"unattended autonomous AI agent write actions idempotency circuit breaker approval queue"`
    - `"ChatGPT Tasks Claude Routines recurring vs one-shot scheduled agent UX"`

---

### Tema B: Güven, Şeffaflık & Enterprise Yönetişim UX

#### F-04 — Autonomy Slider (Dinamik Otonomi & Risk Politikası)

- **Durum:** `[ ] İncelenecek` | `[ ] Planlanacak` | `[ ] Pas Geçildi`
- **2026 Pazar Trendi & Referans Ürünler:**
  - **Cursor Autonomy Slider** ve kurumsal ajan platformlarındaki **Autonomy Budgets / Dials** yaklaşımı, "ya tamamen sor ya hiç sorma" ikiliğini ortadan kaldırarak 2026'nın öne çıkan güven kontrolü oldu.
- **Kullanıcı / Demo Senaryosu:**
  - Header veya ayarlarda 3 kademeli net **Autonomy Mode** seçici:
    - **Supervised (Sıkı):** Tier-1 tekil yazmalar bile onay bekler.
    - **Balanced (Varsayılan):** Mevcut 4-tier politika (Tier-1 anında + `[Undo]`, Tier-2/3 onaylı).
    - **High-Autonomy (Hızlı):** Rutin Tier-2/batch işlemleri otomatik uygular + toplu `[Rollback]` fişi verir; **Tier-3 yıkıcı/zincirleme işlemler her modda kilitli kalır**.
- **Bizim Stack'e Teknik Uyum:**
  - Mevcut deterministik server-side 4-tier HITL motorunun üstüne ince bir politika eşleme katmanı olarak oturur.
  - Workspace bazlı tercih D1'de tutulur (veya DO state'te okunur); UI'da mevcut OKLCH `--status-safe / --status-warn / --status-danger` semantik diliyle birebir eşleşir.
- **Invariant, Kota & Risk Kontrolü:**
  - **Invariant #7 (Kritik):** `High-Autonomy` modu **asla** Tier-3 yıkıcı/irreversible işlemleri veya harici/güvenilmeyen MCP araçlarını bypass etmemeli; politika kontrolü yalnızca istemcide değil, sunucu/tool kodunda deterministik olarak yapılmalıdır.
  - **Prompt injection savunması:** Autonomy seviyesi sistem promptuyla değiştirilememeli; ajan kendi yetkisini yükseltememeli.
  - **Evals:** Yeni politika eşlemeleri için mevcut Tier-1 Vitest + paired adversarial golden eval testlerine vakalar eklenmeli (Invariant #11).
- **Efor / Etki & "Ne Zaman Yap / Ne Zaman Pas Geç?":**
  - **Efor:** Düşük–Orta | **Etki:** Yüksek (özellikle enterprise güven ve ürün olgunluğu algısında).
  - **Ne zaman yap:** Kullanıcı farklı risk iştahlarını deneyimlemek veya demoda "HITL bizim kontrolümüzde" mesajını güçlendirmek istediğimizde.
  - **Ne zaman pas geç:** Mevcut `Balanced` 4-tier politika zaten herkesin ihtiyacını karşılıyorsa ve ayar kalabalığı yaratmak istemiyorsak.
- **Konusu Açıldığında Yapılacak Güncel Web Search Kontrol Listesi:**
  - [ ] Enterprise agentic sistemlerde autonomy slider / policy matrix tasarımları ve kullanıcı hata/rubber-stamping telemetrisi.
  - [ ] "Onay yorgunluğu" (approval fatigue) ile güvenlik arasındaki optimal varsayılan eşikler.
  - **Örnek Sorgular:**
    - `"AI agent autonomy slider UX risk tiers approval fatigue research"`
    - `"enterprise AI agent permission policy human on the loop levels"`

---

#### F-05 — Tıklanabilir Inline Citations + Grounding Inspector

- **Durum:** `[ ] İncelenecek` | `[ ] Planlanacak` | `[ ] Pas Geçildi`
- **2026 Pazar Trendi & Referans Ürünler:**
  - **Perplexity**, **Deep Research** ürünleri ve kurumsal RAG araçlarında "bana güven" dönemi kapandı; kullanıcı her sayısal iddianın veya kararın tam olarak hangi belge chunk'ından, hangi bellekten veya hangi web kaynağından geldiğini **1 tıkla** görmek istiyor.
- **Kullanıcı / Demo Senaryosu:**
  - Ajan yanıtlarında `[DOC-1]`, `[MEM-4]`, `[WEB-2]` şeklinde kompakt, tıklanabilir mikro chip'ler (hover'da kısa önizleme).
  - Chip'e tıklandığında mevcut **Right Split Pane** açılır ve ilgili `kb_documents` chunk'ı (veya `kb_memories` kaydı + oluşturulma/supersede geçmişi ya da web URL özeti) vurgulu gösterilir.
- **Bizim Stack'e Teknik Uyum:**
  - `kb_documents`, `kb_memories` ve `web_*` tool çıktıları zaten tekil ID ve kaynak metni döndürüyor.
  - Right Split Pane (`Layout A`) ve `streamdown` render hattı hazır; sunucu tarafında yalnızca o turda **gerçekten getirilmiş** ID'lerden oluşan bir citation registry ile eşleştirme yapılır.
- **Invariant, Kota & Risk Kontrolü:**
  - **Halüsinasyonlu citation koruması:** LLM'in uydurduğu veya o turda retrieve edilmemiş `[DOC-99]` gibi referanslar tıklanabilir sahte link olarak render edilmemeli (server/client sanitizer ile doğrula).
  - **Invariant #14 (TR/EN Post-RAG Anchor):** Alıntı içerikleri İngilizce/Türkçe karışık olsa bile yanıt dilini kaçırmamak için post-RAG dil direktifi korunmalı.
  - **Invariant #2:** Tıklanıp detay açıldığında D1'den `status = 'active'` kontrolüyle okunmalı (silinmiş/superseded kaynak varsa dürüstçe *"Silindi / Güncellendi"* etiketi gösterilmeli).
  - **Invariant #15:** Inline chip'ler `12px` minimum font, WCAG AA kontrast ve klavye ile erişilebilir `<button>` olmalı.
- **Efor / Etki & "Ne Zaman Yap / Ne Zaman Pas Geç?":**
  - **Efor:** Düşük | **Etki:** Yüksek (en iyi efor/getiri oranına sahip güven yükselticilerden biri).
  - **Ne zaman yap:** RAG kalitesini gözle görülür biçimde kanıtlamak ve demoda *"uydurmadan kaynağa dayalı konuşuyor"* etkisini büyütmek istediğimizde.
  - **Ne zaman pas geç:** RAG / Web Research yerine sadece saf görev yönetimi senaryoları öncelikliyse.
- **Konusu Açıldığında Yapılacak Güncel Web Search Kontrol Listesi:**
  - [ ] Vercel AI SDK v7 (`source` / `SourceUrlUIPart` / `SourceDocumentUIPart`) yerleşik citation stream desteğinin güncel hali.
  - [ ] `streamdown` (aktif sürümümüz `^2.8.3`) içinde custom inline badge/citation rendering için en temiz yöntem.
  - [ ] RAG citation grounding doğrulaması ve "attribution hallucination" önleme teknikleri.
  - **Örnek Sorgular:**
    - `"Vercel AI SDK source citations UIPart streaming React"`
    - `"RAG inline citations UX verification hover card grounding"`
    - `"streamdown custom inline component citation badges"`

---

#### F-06 — Immutable Action Audit Log & Global Rollback Timeline

- **Durum:** `[ ] İncelenecek` | `[ ] Planlanacak` | `[ ] Pas Geçildi`
- **2026 Pazar Trendi & Referans Ürünler:**
  - Arka planda ve çok adımlı çalışan ajanlarda *"az önce kim neyi değiştirdi, neden yaptı ve nasıl geri alırım?"* sorusu SOC2, HIPAA ve EU AI Act gibi uyumluluk beklentilerinin merkezine oturdu.
  - Lider ürünlerde ajan eylemleri sohbet metni gibi değil, **diff + replay + rollback destekli işlem defteri (transaction log)** olarak sunulur.
- **Kullanıcı / Demo Senaryosu:**
  - Sol raydan veya Workspace Hub'dan açılan kronolojik **"Activity / Audit Trail"** sekmesi.
  - Her ajan aksiyonu: zaman damgası, tetikleyen kullanıcı/skill/alarm, araç adı, risk tier'ı (`T0–T3`), HITL kararı (`auto` / `approved` / `rejected` / `undone`), etkilenen kayıtların **öncesi → sonrası diff özeti**, geri alınabilir işlemler için global `[Undo]` butonu ve varsa Langfuse trace ID bağlantısı.
- **Bizim Stack'e Teknik Uyum:**
  - D1 üzerinde tek bir yeni `agent_audit_log` tablosu (workspace bazlı izole, `96h` reaper'a dahil).
  - Mevcut tool yürütme katmanı ve HITL karar noktaları zaten merkezi olduğu için olay kaydı tek yerden deterministik yazılabilir.
  - Langfuse JS v6 trace ID'leri doğrudan her satıra ilişkilendirilerek geliştirici/admin derin incelemesi sağlanabilir.
- **Invariant, Kota & Risk Kontrolü:**
  - **Invariant #10 (D1 indeks & kota):** `(workspace_id, created_at DESC)` ve `(workspace_id, entity_type, entity_id)` indeksleri zorunlu; sayfalı (`LIMIT 25–50`) okuma ile Free Tier satır-okuma kotası korunmalı. Tier-0 yüksek hacimli aramaları varsayılan olarak özetleyip yalnızca yazma/HITL/hata olaylarını kalıcı tutmak D1 kotasını korur.
  - **Invariant #14:** Kayıtlar dil-bağımsız `{ code, params }` olarak saklanmalı; kullanıcı TR ↔ EN değiştirdiğinde geçmiş loglar doğru dilde render edilmeli.
  - **Invariant #4:** Diff payload'ları sadece yapısal metin/alan farkı tutmalı; asla raw base64/binary içermemeli.
  - **PII / Secret Hijyeni:** Hassas API anahtarları veya token'lar log'a yazılmadan maskelenmeli.
- **Efor / Etki & "Ne Zaman Yap / Ne Zaman Pas Geç?":**
  - **Efor:** Düşük–Orta | **Etki:** Yüksek (özellikle kurumsal/portföy/teknik değerlendirmelerde).
  - **Ne zaman yap:** `Autonomy Slider` (`F-04`) veya `Ambient Agents` (`F-01`) eklendiğinde — otonomi arttıkça denetlenebilirlik zorunlu hale gelir.
  - **Ne zaman pas geç:** Tek kullanıcılı basit sohbet akışında mevcut chat içi immutable receipt kartları yeterli görülüyorsa.
- **Konusu Açıldığında Yapılacak Güncel Web Search Kontrol Listesi:**
  - [ ] EU AI Act / SOC2 açısından AI agent audit log minimum alan gereksinimleri (traceability, immutability, retention).
  - [ ] Cloudflare D1 append-only audit log boyut yönetimi, arşivleme (R2 JSONL/Iceberg?) ve sorgu maliyeti.
  - **Örnek Sorgular:**
    - `"AI agent audit log schema immutable diff rollback best practices"`
    - `"Cloudflare D1 append only audit log pagination retention strategy"`

---

#### F-07 — Client Elicitation Kartları (Belirsizlikte Yapısal Netleştirme)

- **Durum:** `[ ] İncelenecek` | `[ ] Planlanacak` | `[ ] Pas Geçildi`
- **2026 Pazar Trendi & Referans Ürünler:**
  - Modern agentic UX'te ajan, eksik parametreli bir istek (*"Gelecek haftanın sprintini planla"*, *"Ekibi dengele"*) aldığında ya körlemesine tahmin yapıp hata üretmek yerine ya da düz metin 6 soru sormak yerine **interaktif mikro-form / seçim chip'leri** sunar.
  - MCP Elicitation ve modern assistant arayüzlerinin temel yapı taşıdır.
- **Kullanıcı / Demo Senaryosu:**
  - Ajan `ask_clarification` benzeri hafif bir araç çağırır; chat içinde kompakt bir kart açılır (ör. tek/çoklu seçim chip'leri, tarih aralığı, hedef ekip üyesi, kapsam toggle'ı).
  - Kullanıcı 2 tıkla tercihini seçip gönderir; ajan eksik varsayımla uğraşmadan doğrudan doğru tool çağrılarını üretir.
- **Bizim Stack'e Teknik Uyum:**
  - Mevcut Level-1 Static GenUI kart mimarisi ve Vercel AI SDK v7 `ToolUIPart` etkileşim/onay yaşam döngüsüyle doğal uyum.
  - Ekstra LLM maliyeti getirmez; tam tersine hatalı tool çağrılarını ve boşa giden çok turlu düzeltmeleri azaltır.
- **Invariant, Kota & Risk Kontrolü:**
  - **Aşırı soru yorgunluğu (over-elicitation):** Sistem promptu ve/veya evaluation seti ile yalnızca **gerçek belirsizlik veya yüksek etki** durumlarında tetiklenmeli (açık ve basit komutlarda ekstra sürtünme yaratmamalı).
  - **Invariant #15:** Seçim chip'leri ve butonlar mobilde `>= 44px` tap target, WCAG AA kontrast, `aria-label` ve Türkçe karakter güvenliği sağlamalı.
  - **Invariant #14:** Elicitation soruları kullanıcının o anki mesaj diline (TR/EN) uymalı.
- **Efor / Etki & "Ne Zaman Yap / Ne Zaman Pas Geç?":**
  - **Efor:** Düşük | **Etki:** Orta–Yüksek (sohbet kalitesi ve ilk denemede başarı oranını ciddi yükseltir).
  - **Ne zaman yap:** Kullanıcıların kısa/eksik prompt'larla ajanı sık sık yanlış yöne sürüklediğini gözlemlediğimizde.
  - **Ne zaman pas geç:** Mevcut `Skill Starters` parametreli şablonları bu ihtiyacı yeterince çözüyorsa.
- **Konusu Açıldığında Yapılacak Güncel Web Search Kontrol Listesi:**
  - [ ] Agentic UX'te clarifying question cards / elicitation UI desenleri (kullanıcıyı ne zaman bölmeli, ne zaman akıllı varsayılan seçmeli?).
  - [ ] Vercel AI SDK v7 client-side tool / `addToolOutput` / human-input bekleme akışının DO hibernation ile uyumu.
  - **Örnek Sorgular:**
    - `"agentic UX client elicitation clarification card patterns"`
    - `"Vercel AI SDK v7 interactive tool user input confirmation hibernation"`

---

### Tema C: Multimodal, Hafıza Evrimi & İleri Analitik

#### F-08 — Voice Brief (Push-to-Talk Sesli Komut & Sesli Yönetici Özeti)

- **Durum:** `[ ] İncelenecek` | `[ ] Planlanacak` | `[ ] Pas Geçildi`
- **2026 Pazar Trendi & Referans Ürünler:**
  - Kişisel/executive asistanlarda (LiveKit, Pipecat, ElevenLabs, mobil voice-first asistanlar) iki pratik akış öne çıkıyor: **Voice-to-Action Brief** (*"toplantıdan çıktım, 30 saniye konuşayım, görevleri açıp dağıt"*) ve **Audio Morning Brief** (*"bugünün özetini 45 saniye dinleyeyim"*).
- **Kullanıcı / Demo Senaryosu:**
  - Composer'da 1 adet **Push-to-Talk mikrofon butonu** (tam duplex WebRTC yerine önce güvenilir, düşük maliyetli sesli brif).
  - Konuşma kaydedilir → Workers AI STT ile metne döner → mevcut **Observe → Extract → HITL Preview → Commit** hattına girer ve tek bir Tier-2 toplu görev/hafıza önizleme kartı çıkarır.
  - Opsiyonel faz 2: Sabah brifingini veya ajan yanıtını *"Sesli Dinle"* butonuyla okuma (TTS).
- **Bizim Stack'e Teknik Uyum:**
  - Cloudflare Workers AI ekosisteminde ek vendor gerektirmeden şu ses modelleri listelenmiştir:
    - **STT:** `@cf/openai/whisper-large-v3-turbo` (çok dilli, TR/EN güçlü), `@cf/deepgram/nova-3` (düşük gecikme streaming).
    - **TTS:** `@cf/deepgram/aura-1`, `@cf/deepgram/aura-2-en`, `@cf/deepgram/aura-2-es`, `@cf/myshell-ai/melotts`.
    - **Turn detection (gerçek zamanlı faz için):** `@cf/pipecat-ai/smart-turn-v2`.
  - *(Not: Türkçe TTS için `aura-2` dil kapsamı mutlaka güncel olarak kontrol edilmeli; Türkçe destek yoksa MeloTTS / tarayıcı SpeechSynthesis / başka Workers AI modeli karşılaştırılmalı.)*
- **Invariant, Kota & Risk Kontrolü:**
  - **Invariant #4:** Ham ses kayıtları asla D1 veya DO SQLite'ta base64 olarak tutulmamalı; bellekten transkripsiyona akmalı veya gerekiyorsa geçici R2 nesnesi olarak saklanıp temizlenmelidir.
  - **Kota:** Workers AI `10,000 Neurons/day` Free Tier kotası ses süresine göre hızlı tükenebilir; kayıt süresi limiti (ör. `max 60–90 sn`) ve demo workspace başına günlük limit şarttır.
  - **Privacy (Invariant #13):** Tarayıcı mikrofon izni açık kullanıcı etkileşimiyle istenmeli; ses işleme yolu ZDR (Workers AI) vs üçüncü parti açıkça belirtilmeli.
  - **Erişilebilirlik (Invariant #15):** Klavye kısayolu, `prefers-reduced-motion` uyumlu dalga/kayıt göstergesi ve transkript düzenleme alanı olmalı.
- **Efor / Etki & "Ne Zaman Yap / Ne Zaman Pas Geç?":**
  - **Efor:** Düşük–Orta (Push-to-Talk STT) / Yüksek (Tam real-time WebRTC voice loop) | **Etki:** Çok Yüksek (demolarda anında dikkat çeker).
  - **Ne zaman yap:** Çoklu modalite hikayesini görselden (fotoğraf/PDF) sese genişletmek istediğimizde.
  - **Ne zaman pas geç:** Kullanıcıların masaüstü klavye öncelikli kullanımı baskınsa veya Workers AI günlük Neurons kotası zaten sınırdaysa.
- **Konusu Açıldığında Yapılacak Güncel Web Search Kontrol Listesi:**
  - [ ] Cloudflare Workers AI güncel STT/TTS model kataloğu, **Türkçe WER/kalitesi** ve Neurons/dakika maliyetleri.
  - [ ] `@cf/deepgram/aura-2` veya yeni Workers AI TTS modellerinde Türkçe dil desteğinin eklenip eklenmediği.
  - [ ] Tarayıcı `MediaRecorder` MIME türleri (Safari/Chrome/Firefox uyumluluğu: `webm/opus` vs `mp4/aac`) ve Worker'a streaming upload.
  - **Örnek Sorgular:**
    - `"Cloudflare Workers AI whisper-large-v3-turbo pricing neurons Turkish"`
    - `"Cloudflare Workers AI TTS Turkish Aura MeloTTS 2026 2027"`
    - `"MediaRecorder cross browser audio format Whisper compatibility"`

---

#### F-09 — User-Defined Skills / Procedural Memory ("Ajanına Öğret")

- **Durum:** `[ ] İncelenecek` | `[ ] Planlanacak` | `[ ] Pas Geçildi`
- **2026 Pazar Trendi & Referans Ürünler:**
  - **Claude `SKILL.md`**, **Cursor Rules**, **Mem0 Procedural Memory** ve **Cloudflare Agents Workspace Skills** (`/workspace/.agents/skills/`) trendiyle kullanıcılar tekrarlayan iş akışlarını ajana kalıcı olarak öğretmek istiyor.
- **Kullanıcı / Demo Senaryosu:**
  - Şu an `src/shared/skills.ts` içindeki 4–5 statik başlangıç skill'i yanında, kullanıcı kendi **Custom Playbook / Skill**'ini oluşturabilir (isim, prompt şablonu, gerekli plugin kapsamı, read-only/yazma etiketi).
  - İleri seviye varyasyon: Ajan başarılı 4–5 adımlı bir iş akışından sonra *"Bunu tekrar kullanılabilir Skill olarak kaydetmek ister misin?"* diye tek tıkla önerebilir.
- **Bizim Stack'e Teknik Uyum:**
  - [`ARCHITECTURE.md`](../ARCHITECTURE.md) Bölüm 7, `saved_skills` D1 tablosu ve `/api/skills` endpoint'ini **v1 için** gereksiz DB yükü olarak *Ruled Out* listesine almıştı; v2'ye geçerken bu karar bilinçli olarak yeniden değerlendirilmelidir.
  - D1 `workspace_skills` tablosu + mevcut Skill Starters UI çubuğuyla kolayca birleşir.
- **Invariant, Kota & Risk Kontrolü:**
  - **Prompt injection / güvenlik:** Kullanıcı tarafından tanımlanan skill metinleri asla sistem güvenlik kurallarını veya deterministik server-side HITL katmanını (Invariant #7) zayıflatamamalıdır; skill yalnızca *kullanıcı intent şablonu* gibi davranmalı, yetki genişletememelidir.
  - **Invariant #10:** `workspace_id` indeksli tablo, demo reaper temizliği ve makul skill sayısı limiti (ör. workspace başına max `10–20` skill).
  - **Invariant #14:** Skill başlık/açıklamaları kullanıcı verisi olduğu için `text-transform: uppercase` uygulanmamalı (Türkçe `i`/`İ`, `ı`/`I`).
- **Efor / Etki & "Ne Zaman Yap / Ne Zaman Pas Geç?":**
  - **Efor:** Orta | **Etki:** Orta–Yüksek (tekrar eden ekip rutinleri olan kullanıcılar için güçlü bağlılık).
  - **Ne zaman yap:** Demo aşamasından gerçek düzenli kullanım / v2 kişiselleştirme aşamasına geçerken.
  - **Ne zaman pas geç:** Tek seferlik ziyaretçi odaklı v1/demo döneminde statik `src/shared/skills.ts` zaten yeterliyse.
- **Konusu Açıldığında Yapılacak Güncel Web Search Kontrol Listesi:**
  - [ ] `SKILL.md` / Agent Skills açık standardı ve Cloudflare Agents SDK Workspace Skills entegrasyonunun güncel durumu.
  - [ ] Procedural memory tasarımında *skill drift*, eski skill'lerin budanması ve prompt-injection izolasyonu.
  - **Örnek Sorgular:**
    - `"Agent Skills SKILL.md open standard Cloudflare Agents SDK"`
    - `"procedural memory AI agents learning reusable workflows security"`

---

#### F-10 — Temporal Memory & Decay (`valid_until`, Bayatlama & Provenance)

- **Durum:** `[ ] İncelenecek` | `[ ] Planlanacak` | `[ ] Pas Geçildi`
- **2026 Pazar Trendi & Referans Ürünler:**
  - 2026 hafıza mimarilerinin (**Zep / Graphiti** bi-temporal knowledge graphs, **Mem0**) ortak ilkesi: *"Kalıcılığı planlamadan önce unutmayı planla."*
  - Şirket gerçekleri zamanla değişir; son kullanma tarihi olmayan hafızalar aylar sonra bayat kural halüsinasyonuna yol açar.
- **Kullanıcı / Demo Senaryosu:**
  - Kullanıcı *"Q1 sonuna kadar tüm tasarım işleri Selin'e gitsin"* dediğinde sistem `valid_until = '2027-03-31'` alanını çıkarır (önizleme/onay kartında görünür).
  - Süresi dolan hafızalar RAG sonuçlarına artık enjekte edilmez; KB Inspector'da **"Süresi Dolmuş / Gözden Geçirilecek"** filtresiyle kullanıcı ister uzatır, ister arşivler.
  - `last_accessed_at` ve `source_ref` (hangi chat mesajı / belgeden öğrenildiği) ile tam izlenebilirlik (provenance).
- **Bizim Stack'e Teknik Uyum:**
  - `kb_memories` tablosuna expand-contract (additive, nullable) kolonlar: `valid_until`, `last_accessed_at`, `source_ref`.
  - Mevcut `zero-zombie` D1 hydration yapısına sadece `AND (valid_until IS NULL OR valid_until >= ?)` koşulu eklenir (JS ISO tarihi bound param olarak — Invariant #11).
  - Süre dolum temizliğinde mevcut `deleteByIds()` hattı yeniden kullanılır.
- **Invariant, Kota & Risk Kontrolü:**
  - **Invariant #2 (Kritik):** Zamansal/durumsal filtreleri **asla Vectorize metadata hard-filter olarak koyma!** Vectorize sorgusu her zaman filtresiz + over-fetch kalmalı; `valid_until` ve `status = 'active'` filtrelemesi D1 hydration katmanında yapılmalıdır.
  - **Invariant #3:** `kb_documents` ve `kb_memories` ayrı kalmalı; çelişen ama geçerlilik tarihleri örtüşen kurallar yine `CONFLICT` kartı üretmelidir.
  - **Invariant #10:** `kb_memories(workspace_id, status, valid_until)` bileşik indeksi eklenmeli; D1 Free Tier satır-yazma kotasını şişirmemek için `last_accessed_at` her aramada senkron güncellenmek yerine throttled veya `ctx.waitUntil` ile güncellenebilir.
- **Efor / Etki & "Ne Zaman Yap / Ne Zaman Pas Geç?":**
  - **Efor:** Düşük–Orta | **Etki:** Orta–Yüksek (uzun ömürlü hafıza kalitesi ve teknik derinlik).
  - **Ne zaman yap:** Hafıza tablosu büyüdüğünde veya *"geçici kurallar / dönemlik politikalar"* senaryosunu desteklemek istediğimizde.
  - **Ne zaman pas geç:** Kısa ömürlü (`96h`) demo workspace'lerde süre dolumu kullanıcı tarafından nadiren deneyimlenecekse (örnek/seed verilerle gösterilmeyecekse).
- **Konusu Açıldığında Yapılacak Güncel Web Search Kontrol Listesi:**
  - [ ] Bi-temporal agent memory (`valid_time` vs `transaction_time`) şema pratikleri (Graphiti/Zep/Mem0 güncel yaklaşımı).
  - [ ] Hafıza decay / consolidation scoring (recency + frequency + explicit pin) formülleri ve yanlış unutma riskleri.
  - **Örnek Sorgular:**
    - `"bi-temporal agent memory Graphiti Zep Mem0 schema best practices"`
    - `"AI agent memory decay forgetting consolidation retrieval quality"`

---

#### F-11 — Deep Research Plan Tree & Cloudflare Code Mode (Dynamic Workers Analitiği)

- **Durum:** `[ ] İncelenecek` | `[ ] Planlanacak` | `[ ] Pas Geçildi`
- **2026 Pazar Trendi & Referans Ürünler:**
  - **Deep Research Plan Tree:** Uzun ve çok kaynaklı (Web + KB + Workspace) araştırmalarda boş spinner yerine adım adım canlı **plan-yürütme ağacı** (tamamlanan adımlar, okunan kaynaklar, ara bulgular).
  - **Cloudflare Agents Week 2026 — Dynamic Workers & Code Mode:** LLM'in 15 ayrı JSON tool çağrısı yapmak yerine tek bir izole V8 Worker scripti yazıp zincirleme/analitik işlem yapması (Cloudflare verilerine göre konteynerlerden ~100× hızlı başlatma ve ~%80'e varan token tasarrufu).
- **Kullanıcı / Demo Senaryosu:**
  - *Deep Research:* *"Rakip fiyatlandırmasını web'den araştır, bizim KB'deki fiyat politikamızla karşılaştır ve ekip aksiyon planı çıkar"* → canlı adım ağacı ilerler, sekme kapansa bile `AgentWorkflow` ile tamamlanıp `Inbox`'a düşer.
  - *Code Mode / Data Analysis:* Kullanıcı 500 satırlık bir CSV/XLSX bütçe dosyası yükler → LLM izole bir Dynamic Worker scripti üretir → deterministik toplam/gruplama/anomali hesaplar → sonucu mevcut `render_ui` `BarChart`/`DataTable` bileşenine besler.
- **Bizim Stack'e Teknik Uyum:**
  - Deep Research plan ağacı mevcut **Cloudflare Workflows + SSE `WorkflowInstance.subscribe()`** ve transient `data-status` parçalarıyla doğrudan yapılabilir.
  - Code Mode / Dynamic Workers ise **önce Cloudflare hesap/plan uygunluğu** ve güncel Workers API sınırları doğrulanarak ayrı bir deney/MVP olarak ele alınmalıdır.
- **Invariant, Kota & Risk Kontrolü:**
  - **Plan/Fiyat belirsizliği:** Dynamic Workers ve Sandbox SDK özelliklerinin **mevcut Free/Paid Cloudflare planımızda** kullanılabilirliği ve CPU/memory limitleri canlı kontrol edilmeden mimariye kilitlenmemeli.
  - **Güvenlik:** LLM'in ürettiği dinamik kod **kesinlikle** outbound ağ erişimi kapalı/allowlist'li, strict CPU/memory limitli izole Dynamic Worker içinde çalışmalı; **asla** ana Worker isolate'inde `eval`/`new Function` çalıştırılmamalı!
  - **Invariant #12:** `Web Research` için API key yoksa Deep Research adımları gracefully KB + Workspace ile devam edip web adımında net bilgi vermelidir.
- **Efor / Etki & "Ne Zaman Yap / Ne Zaman Pas Geç?":**
  - **Efor:** Orta (Deep Research Plan Tree) / Yüksek (Code Mode / Dynamic Workers) | **Etki:** Çok Yüksek (teknik derinlik ve gerçek veri analitiği vitrini).
  - **Ne zaman yap:** Karmaşık çok kaynaklı raporlama veya gerçek CSV/Excel analizi ürünün ana satış noktası olduğunda.
  - **Ne zaman pas geç:** Hesap planı Dynamic Workers'ı desteklemiyorsa veya basit JSON/SQL aggregate araçları mevcut kullanım vakalarını zaten çözüyorsa.
- **Konusu Açıldığında Yapılacak Güncel Web Search Kontrol Listesi:**
  - [ ] Cloudflare **Dynamic Workers** / **Code Mode** GA/Beta durumu, plan/fiyat gereksinimleri, API sözdizimi ve güvenlik izolasyonu.
  - [ ] Cloudflare `AgentWorkflow` ve `Workflows v2` güncel eşzamanlılık/streaming kalıpları.
  - [ ] Deep Research UI'larında canlı plan ağacı ve ara-checkpoint (müdahale/iptal) UX pattern'leri.
  - **Örnek Sorgular:**
    - `"Cloudflare Dynamic Workers Code Mode pricing free tier availability"`
    - `"Cloudflare AgentWorkflow durable multi-step deep research SSE"`
    - `"deep research agent UX live plan tree intervention checkpoints"`

---

## 4. Karşılaştırmalı Karar Matrisi & Önerilen Kombinasyon Paketleri

| ID | Özellik | 2026 Talep / "Wow" | Mevcut Stack Uyumu | Tahmini Efor | Başlıca Risk / Not | Öneri |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| **F-01** | **Ambient Agents & Agent Inbox** | Çok Yüksek | Çok Yüksek (DO Alarms + WF) | Orta | Free Tier cron/alarm kotası; demo modunda aktif-workspace/on-demand sınırı | **En güçlü ürün sıçraması** |
| **F-02** | **External MCP Client + Elicitation** | Çok Yüksek | Yüksek (`agents` native MCP) | Orta–Yüksek | SSRF, indirect prompt injection, tool şema şişmesi | **Ekosistem / platform vitrini** |
| **F-03** | **Editable Executive Artifacts** | Yüksek | Çok Yüksek (Split Pane hazır) | Orta | JS çalıştırmadan güvenli Markdown/patch diff sınırı | **Executive iş akışı tamamlayıcı** |
| **F-04** | **Autonomy Slider** | Yüksek | Çok Yüksek (Tier 0–3 hazır) | Düşük–Orta | Tier-3 asla bypass edilmemeli (Invariant #7) | **Enterprise güven sinyali** |
| **F-05** | **Tıklanabilir Citations + Grounding** | Yüksek | Çok Yüksek (Split Pane + KB ID) | Düşük | Halüsinasyonlu ID sanitization; post-RAG dil kilidi | **En iyi efor/getiri (quick win)** |
| **F-06** | **Immutable Audit Log & Rollback** | Yüksek | Yüksek (D1 + Langfuse trace) | Düşük–Orta | D1 okuma/yazma kotası; dil-bağımsız kayıt (Invariant #14) | **F-01 / F-04 ile eşleştir** |
| **F-07** | **Client Elicitation Kartları** | Orta–Yüksek | Çok Yüksek (GenUI + AI SDK) | Düşük | Over-asking yorgunluğu | **Chat kalitesini hızlı yükseltir** |
| **F-08** | **Voice Brief (Push-to-Talk → HITL)** | Çok Yüksek | Çok Yüksek (Workers AI STT) | Düşük–Orta | 10k Neurons/gün; TR TTS desteği doğrulanmalı | **Demoda anında dikkat çeker** |
| **F-09** | **User-Defined Skills / Procedural Mem** | Orta–Yüksek | Yüksek (`skills.ts` evrimi) | Orta | v1 `Ruled Out` yeniden değerlendirilmeli; prompt injection | **V2 kişiselleştirme paketi** |
| **F-10** | **Temporal Memory & Decay** | Orta–Yüksek | Yüksek (D1 hydration) | Düşük–Orta | Vectorize filtre yasağı (Invariant #2); kısa demo ömrü | **Uzun ömürlü KB için ekle** |
| **F-11** | **Deep Research Tree & Code Mode** | Çok Yüksek | Orta–Yüksek (WF / Dyn. Workers) | Orta–Yüksek | Dynamic Workers plan/maliyet kontrolü şart | **Analitik fazda ayrı spike yap** |
| **F-12** | **Scheduled Autonomous Actions & Routines** | Çok Yüksek | Çok Yüksek (DO Alarms + `AgentWorkflow`) | Orta–Yüksek | Idempotency, tool allowlist, circuit breaker, TTL onay; `F-01`'den ayrı UX | **One-Shot MVP veya `F-01`+`F-06` sonrası Faz 2** |

### Önerilen Kombinasyon Paketleri (Hedefe Göre)

1. **Paket 1 — Hızlı Demo Parlatma (Düşük Risk, Yüksek Görünürlük):**
   - `F-05` Tıklanabilir Citations + `F-08` Voice Brief (Push-to-Talk STT) + `F-07` Client Elicitation Kartları.
   - *Neden:* Mevcut mimariyi kırmadan, yeni altyapı bağımlılığı minimumdayken kullanıcı deneyimine ve demo etkisine en hızlı katkıyı sağlar.
2. **Paket 2 — Gerçek Ürün Sıçraması ("Chatbot"tan "Agentic OS"e):**
   - `F-01` Ambient Briefings & Agent Inbox + `F-02` External MCP Client (+ Faz 2 olarak `F-12` Scheduled Autonomous Actions & Routines ve `F-11` Deep Research Plan Tree).
   - *Neden:* Ürünü rakiplerden ayıran proaktif çalışma, zamanlanmış gerçek aksiyon yürütme ve üçüncü parti ekosistem entegrasyonunu getirir.
3. **Paket 3 — Enterprise Governance Vitrini:**
   - `F-04` Autonomy Slider + `F-06` Immutable Action Audit Log & Rollback + `F-03` Editable Executive Artifacts.
   - *Neden:* "Güvenilir, denetlenebilir ve ekip içinde yönetilebilir kurumsal ajan" hikayesini eksiksiz kapatır.

---

## 5. Hızlı Değerlendirme & Session Takip Tablosu

| ID | Feature | Durum | Hedef Plan | Session Notları |
| :--- | :--- | :--- | :--- | :--- |
| `F-01` | Ambient Agents & Agent Inbox | `[ ] İncelenecek` | `—` | |
| `F-02` | External MCP Client + MCP Elicitation | `[ ] İncelenecek` | `—` | |
| `F-03` | Editable Executive Artifacts | `[ ] İncelenecek` | `—` | |
| `F-04` | Autonomy Slider | `[ ] İncelenecek` | `—` | |
| `F-05` | Tıklanabilir Inline Citations + Grounding | `[ ] İncelenecek` | `—` | |
| `F-06` | Immutable Action Audit Log & Rollback | `[ ] İncelenecek` | `—` | |
| `F-07` | Client Elicitation Kartları | `[ ] İncelenecek` | `—` | |
| `F-08` | Voice Brief (Push-to-Talk / Audio Brief) | `[ ] İncelenecek` | `—` | |
| `F-09` | User-Defined Skills / Procedural Memory | `[ ] İncelenecek` | `—` | |
| `F-10` | Temporal Memory & Decay | `[ ] İncelenecek` | `—` | |
| `F-11` | Deep Research Plan Tree & Code Mode | `[ ] İncelenecek` | `—` | |
| `F-12` | Scheduled Autonomous Actions & Routines | `[ ] İncelenecek` | `—` | |
