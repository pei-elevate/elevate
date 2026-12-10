# Autenticação.gov for owners

Owners are private citizens. They have no CMA account, and the municipality should not be issuing
them passwords. Autenticação.gov is the Portuguese state authentication platform: the citizen proves
who they are with the Cartão de Cidadão (CC) or the Chave Móvel Digital (CMD), and the platform
returns a small set of certified attributes.

It is run by **ARTE, IP** — *Agência para a Reforma Tecnológica do Estado* — the new name of AMA,
which kept the same legal personality (NIPC 508 184 509). The site, the protocol templates and the
integration mailbox (`eid@arte.gov.pt`) all use the new name; the technical manuals still say AMA.
This document says ARTE, except when quoting.

## 1. Summary

- **What it gives us.** Login with CC or CMD, plus certified attributes — for a natural person, the
  `NIC` (número de identificação civil) and the full name. Integration is open to public and private
  entities but must be **protocoled with ARTE** ("deverá ser protocolada com a ARTE", [Integrar com o
  Autenticação.gov](https://www.autenticacao.gov.pt/web/guest/integrar-com-o-autenticacao-gov)).
- **Two surfaces, not one.** SAML 2.0 (web browser SSO, HTTP-POST binding) and an OAuth 2.0
  *implicit* flow for attributes. The second is **not OIDC** — there is no discovery document
  (`/.well-known/openid-configuration` returns 404 on both production and pre-production, checked
  December 2026) and no `userinfo` endpoint in the OIDC sense. See §4.4.
- **Cost.** Zero for a public entity: the protocol is "isento de custos" (Clause 4 of the
  [protocol template](https://github.com/amagovpt/doc-AUTENTICACAO/blob/main/protocolos_minutas/ARTE_Protocolo_CMD_Autentica%C3%A7%C3%A3o_P%C3%BAblicos_.docx);
  [Portaria n.º 77/2018, art. 11.º/2](https://diariodarepublica.pt/dr/detalhe/portaria/77-2018-114880292)).
  There is no licence and no per-login fee. The cost is integration work (§8, §9) and support.
- **What CMA must do.** Sign the protocol with ARTE, send a CSR and the portal identification, and
  register the production and pre-production configurations separately (§6). Lead time is **not
  publicly documented — confirm with ARTE**.
- **The plan holds, with one caveat.** Keycloak brokers the SAML half with configuration only, no
  plugin and no Java code — *except* that it cannot emit the AMA-specific SAML extensions that carry
  the requested attributes and the minimum assurance level, and without them the platform assumes
  the maximum level, which is **Cartão de Cidadão only**. CMD would disappear from the login page.
  This is the one thing to settle with ARTE before writing any code (§4.3).

## 2. How an owner logs in

### 2.1 What the citizen sees

The Autenticação.gov login page presents tabs, filtered by the assurance level the service asks for
([Manual de Integração, §10](https://amagovpt.github.io/doc-AUTENTICACAO/Autentica%C3%A7%C3%A3o.Gov_CMD%20-%20Manual%20de%20Integra%C3%A7%C3%A3o.pdf)):

| Tab | How the citizen authenticates | Level |
| --- | --- | --- |
| `CC` | Cartão de Cidadão in a card reader, plus the card's authentication PIN | 4 |
| `CMD` | CMD PIN plus a one-time code by SMS, e-mail, the gov.pt app, or a QR code read by the app | 3 |
| `CMD` (e-mail / Twitter) | CMD with an e-mail address or a Twitter account | 2 |
| `UPP` | Username and password ("Autenticação Simples") | 1 |
| `RSS` | Social networks | 1 |

At **level 3** — the CMD level, and the one we want — the platform shows two tabs, CC and CMD. At
level 4 only CC is available ("Não é possível estabelecer política de apresentação, só o cartão de
cidadão está disponível", same section). Levels 1–2 exist but are described by ARTE as being for
services "onde apenas é relevante conhecer o e-mail do utilizador, como por exemplo subscrições de
*newsletter*" ([Outros meios de
autenticação](https://www.autenticacao.gov.pt/web/guest/outros-meios)) — they cannot return a NIC.

### 2.2 With the Cartão de Cidadão

1. The owner clicks *Entrar*, Elevate redirects to Keycloak, Keycloak redirects to the FA with a
   signed SAML `AuthnRequest`.
2. The FA asks the citizen to authorise the attributes Elevate requested. The citizen can refuse
   some or all of them ("O utilizador tem a possibilidade de confirmar (ou negar) alguns ou todos os
   atributos", Manual §12.1).
3. The citizen picks the CC tab, inserts the card in the reader and types the authentication PIN.
   The PIN triggers a cryptographic operation on the card; that is what makes this level 4.
4. The FA posts a signed `SAMLResponse` back to Keycloak, which validates it, maps the attributes
   and issues its own OIDC token to Elevate.

The card supplies the identity itself: `NIC`, name, `NIF` and date of birth come with either
mechanism. CMD is not a prerequisite for knowing who the owner is — what only CMD provides is the
e-mail and the mobile number (§4.5).

### 2.3 With the Chave Móvel Digital

1–2. Same redirection and consent.
3. The citizen inserts the phone number and the CMD PIN, then a one-time numeric code received by
   SMS, by the gov.pt app, or reads a QR code with the app. In the app, biometrics (face or
   fingerprint) replace the code ([Autenticação com
   CMD](https://www.autenticacao.gov.pt/web/guest/chave-movel-digital/autenticacao)).
4. Same `SAMLResponse` as above; the difference is invisible to Elevate.

The QR option inside the CMD tab is handled by the FA page itself. Services that want to *start* a
QR authentication from their own screen use a different path — a REST+JWT exchange with the FA's
"Sistema de Autorizações", which needs an asynchronous callback address from the service provider
(Manual §12, "Autenticação por QRCode", and §12.1). Elevate does not need it.

### 2.4 The citizen with no CMD and no card reader

At level 3 this citizen cannot log in at all. There is no CC-without-reader path: the card's PIN
operation requires the card in a reader. The platform's own low-assurance fallbacks (username and
password, social networks) do not identify the person and are explicitly aimed at newsletter-grade
services, so they cannot be used to prove ownership of an elevator.

Two things follow:

- **Getting a CMD is the realistic answer, and it does not require a reader.** Activation is free
  and can be done with the gov.pt app (CC + face capture, no reader), with the CC and a reader, with
  Portal das Finanças credentials plus a letter, or in person at an Espaço Cidadão or a Loja de
  Cidadão ([Ativar a
  CMD](https://www.autenticacao.gov.pt/web/guest/cmd-pedido-chave)). That should be the message on
  the login screen, with a link.
- **Elevate still needs a fallback**, because a condominium administrator may be elderly, may be a
  company, or may simply refuse. The fallback should not be open self-registration: the CMA already
  curates `owners` (name, NIF, e-mail), so the safe shape is an invitation from the municipality that
  binds a local Keycloak account to an existing `owners` row. That is a product decision, not an
  Autenticação.gov one — see §8, option (d).

## 3. Architecture

```
owner's browser
   │  1. GET /  (no session)
   ▼
Elevate SPA (React)  ──2. redirect──▶  Keycloak (realm "elevate")
                                          │  3. SAML AuthnRequest (HTTP-POST, signed)
                                          ▼
                                    Autenticação.gov  ("FA")
                                          │  4. citizen authenticates (CC / CMD)
                                          │  5. SAMLResponse (signed, attributes)
                                          ▼
                                       Keycloak
                                          │  6. OIDC authorization code + PKCE
                                          ▼
Elevate SPA  ──7. Bearer token──▶  FastAPI  ──8. JWKS lookup, find user by subject──▶ Postgres
```

The important consequence: **Elevate never speaks SAML and never sees a SAML assertion.** The FA's
attributes stop at Keycloak, which decides which of them become OIDC claims. That keeps
`get_current_user` a plain OIDC validator, exactly as `docs/architecture/Keycloak.md` assumed.

| Hop | Sees | Does not see |
| --- | --- | --- |
| Browser ↔ Keycloak | Keycloak session cookie, OIDC codes | the citizen's CC PIN |
| Keycloak ↔ FA | SAML assertion with the requested attributes | Elevate's database |
| Elevate backend | Keycloak access token (subject, roles, mapped claims) | the citizen's NIC unless we map it into a claim |

One realm is enough. Keycloak supports several identity providers per realm and a per-request hint,
so which login a given audience sees is a login-page decision, not an architecture decision.

## 4. Protocol and configuration details

### 4.1 Environments and endpoints

The FA has a pre-production and a production environment, configured separately and with separate
certificates (Manual §12.1; [LER PRIMEIRO —
SAML](https://github.com/amagovpt/doc-AUTENTICACAO/blob/main/SAML/PR%C3%89-PRODU%C3%87%C3%83O/LER%20PRIMEIRO%20-%20INFORMA%C3%87%C3%83O%20NECESS%C3%81RIA%20-%20SAML%20-%20PR%C3%89-PRODU%C3%87%C3%83O.pdf)).

| Purpose | Pre-production | Production |
| --- | --- | --- |
| SAML requests (SP → FA) | `https://preprod.autenticacao.gov.pt/fa/Default.aspx` | `https://autenticacao.gov.pt/fa/Default.aspx` |
| OAuth entry | `https://preprod.autenticacao.gov.pt/OAuth/AskAuthorization` | `https://autenticacao.gov.pt/OAuth/AskAuthorization` |
| OAuth static return page | `https://preprod.autenticacao.gov.pt/OAuth/Authorized` | `https://autenticacao.gov.pt/OAuth/Authorized` |
| Attribute API | `https://preprod.autenticacao.gov.pt/OAuthResourceServer/Api/AttributeManager` | `https://autenticacao.gov.pt/OAuthResourceServer/Api/AttributeManager` |
| QR-code REST (only if we ever use it) | `https://ppr.autenticacao.gov.pt/AuthorizationSystemFrontend/...` | `https://www.autenticacao.gov.pt/AuthorizationSystemFrontend/...` |

All of the above were reachable in December 2026. The SAML and OAuth entry points answer on both
environments; the attribute API only accepts POST (405 on GET). The production OAuth rows follow the
documented pre-production pattern and the production base used by the QR flow in Manual §12.1 —
**confirm the exact production OAuth URLs with ARTE when the protocol is signed.**

There is **no IdP metadata URL and no discovery document**. The signing certificate is distributed as
a `.p7b` file in the documentation repository:

| Environment | File | SHA-1 thumbprint of the certificate |
| --- | --- | --- |
| Pre-production | `SAML/Certificados SAML/PRÉ-PRODUÇÃO/idp.saml.preprod.autenticacao.gov.pt.p7b` | `318E146F52FA32E58E02884A0FAB956712513DAF` |
| Production | `SAML/Certificados SAML/PRODUÇÃO/idp.saml.autenticacao.gov.pt.p7b` | `4DCD7D8CB686ED219DBDD440E17CFFEDB59FEE6C` |

([Certificados SAML,
README](https://github.com/amagovpt/doc-AUTENTICACAO/blob/main/SAML/Certificados%20SAML/README.md).)

### 4.2 SAML: what the service provider must send

- Profile: SAML 2.0 **Web Browser SSO**, **HTTP-POST binding** for the `AuthnRequest` ("O pedido de
  autenticação SAML 2.0 é enviado do fornecedor de serviços para o Autenticação.Gov usando o binding
  HTTP POST", Manual §12.1.1.1). `RelayState` is returned untouched and should be used for state.
- **Every SAML message is signed** ("Todas as mensagens SAML são assinados digitalmente", Manual
  §12.1), and the `AuthnRequest` must be signed with the certificate ARTE issues from our CSR:
  "este certificado permitirá ao Autenticação.Gov validar os pedidos SAML enviados pelo fornecedor
  de serviços" (Manual §12.1).
- The requested attributes and the minimum assurance level travel in a **custom `<Extensions>`
  block**, in the namespace `http://autenticacao.cartaodecidadao.pt/atributos`:

  ```xml
  <Extensions>
    <fa:RequestedAttributes xmlns:fa="http://autenticacao.cartaodecidadao.pt/atributos">
      <fa:RequestedAttribute Name="http://interop.gov.pt/MDC/Cidadao/NIC"
                             NameFormat="urn:oasis:names:tc:SAML:2.0:attrname-format:uri"
                             isRequired="True"/>
    </fa:RequestedAttributes>
    <fa:FAAALevel xmlns:fa="http://autenticacao.cartaodecidadao.pt/atributos">3</fa:FAAALevel>
  </Extensions>
  ```

  The presentation policy (which tabs to show or hide) is a second extension in
  `http://autenticacao.cartaodecidadao.pt/presentationpolicy` (Manual §9.2 and §10.2).
- The eId is **not** in `NameID`: "Autenticação.Gov will not use NameId to contain the user's eId, it
  will be a separate attribute" (Manual §12.1.1.9). Identify the user from the `NIC` attribute.
- The assertion carries a per-attribute `fa:AttributeStatus="Available"` and an `Audience` equal to
  our entityID (Manual §12.1.1.31). Attributes that were not obtained come back empty or `null`.
- Single logout is optional and is configured either statically (a URL given to ARTE) or dynamically
  in the logout request (Manual §5, §12.1.8).

### 4.3 Keycloak as broker: what works and what does not

Keycloak 26.8.2 — the version in `compose.yml` — is the reference here, and the documentation used is
the [Server Administration Guide for
26.8.2](https://www.keycloak.org/docs/26.8.2/server_admin/) (§ "SAML v2.0 Identity Providers",
"Mapping claims and assertions", "First login flow", "Configuring realm keys").

**Works, configuration only:**

| Need | Keycloak setting |
| --- | --- |
| Talk SAML to the FA | Identity Providers → Add → *SAML v2.0* |
| Entity ID we present | *Service Provider Entity ID* — must equal the Issuer registered with ARTE |
| FA endpoint | *Single Sign-On Service URL* = the `.../fa/Default.aspx` above |
| Validate the FA's signature | *Validating X509 Certificates* = the FA certificate (extract the PEM from the `.p7b`), *Use metadata descriptor URL* off |
| Verify the issuer | *Identity Provider Entity ID* — see the open question in §10, the 2011 example assertion uses `https://autenticacao.cartaodecidadao.pt` |
| POST binding for the request | *HTTP-POST Binding for AuthnRequest* = ON |
| Sign our requests with the ARTE certificate | *Want AuthnRequests Signed* = ON; Keycloak signs "using the realm's keypair", so the key pair generated from our CSR must be imported as a realm key (Realm settings → Keys → Providers → *rsa*, "Adding an existing key pair and certificate") |
| Identify the user | *Principal Type* = `Attribute [Name]`, *Principal Attribute* = `http://interop.gov.pt/MDC/Cidadao/NIC` |
| Map attributes | Identity provider → Mappers → *Attribute Importer*, one per attribute URI |
| Our ACS URL | `https://<host>/realms/elevate/broker/autenticacao-gov/endpoint` |

Keycloak also publishes an SP descriptor at
`https://<host>/realms/elevate/broker/autenticacao-gov/endpoint/descriptor`, but ARTE does not
consume metadata: its form asks for Issuer, ProviderName, logout method, a CSR and a technical
e-mail, and nothing else ([LER PRIMEIRO —
SAML](https://github.com/amagovpt/doc-AUTENTICACAO/blob/main/SAML/PR%C3%89-PRODU%C3%87%C3%83O/LER%20PRIMEIRO%20-%20INFORMA%C3%87%C3%83O%20NECESS%C3%81RIA%20-%20SAML%20-%20PR%C3%89-PRODU%C3%87%C3%83O.pdf)).
The ACS URL therefore has to be agreed by e-mail with ARTE; it is not in the form.

**Does not work, and this is the caveat:**

1. **No custom `<Extensions>`.** Keycloak's SAML identity provider builds a fixed `AuthnRequest`:
   NameID policy, requested AuthnContext, and its own KeyInfo extension for the redirect binding.
   There is no hook for provider-specific extensions
   ([`SAMLIdentityProvider.java`](https://github.com/keycloak/keycloak/blob/main/services/src/main/java/org/keycloak/broker/saml/SAMLIdentityProvider.java),
   verified on the `main` branch, December 2026). So Keycloak cannot send
   `fa:RequestedAttributes`, `fa:FAAALevel` or the presentation policy.
2. **The consequence is concrete.** Without `FAAALevel` the FA "assume-se o valor de confiança
   máximo" (Manual §9.2) — level 4 — and at level 4 "só o cartão de cidadão está disponível"
   (Manual §10.1). **CMD would not appear on the login page**, which defeats the point.
3. **No official or community Keycloak provider exists.** The AMA GitHub organisation
   ([github.com/amagovpt](https://github.com/orgs/amagovpt/repositories)) publishes the middleware,
   the documentation and the protocol templates; it publishes nothing for Keycloak. A GitHub search
   finds only two small third-party projects, one a .NET SAML client from 2018 and one a Laravel
   OAuth2-implicit wrapper from 2021.

Three ways out, in order of preference:

- **Ask ARTE to fix the attribute set and the level 3 requirement in the SP registration**, server
  side, so that an `AuthnRequest` without extensions is served correctly. Some entities must be in
  this position already. If the answer is yes, §4.3 becomes pure configuration.
- **A small Keycloak provider that injects the two extensions.** Keycloak has a SPI for exactly this:
  `SamlAuthenticationPreprocessor.beforeSendingLoginRequest` is called after Keycloak builds the
  `AuthnRequest` and before it is signed, and its return value is what gets signed and sent
  ([`SamlAuthenticationPreprocessor`](https://github.com/keycloak/keycloak/blob/main/services/src/main/java/org/keycloak/protocol/saml/preprocessor/SamlAuthenticationPreprocessor.java),
  called in `SAMLIdentityProvider.performLogin`). A JAR dropped into `providers/` therefore adds
  `<fa:RequestedAttributes>` and `<fa:FAAALevel>3</fa:FAAALevel>` with no fork and no subclassing:
  about a hundred lines, a `META-INF/services` entry, and `kc.sh build`. The cost is shipping and
  rebuilding a JAR when Keycloak upgrades, and scoping it to this identity provider so it does not
  touch other SAML brokers.
- **Accept CC only** (level 4, no extension needed). It works today with configuration alone, but it
  excludes every owner without a card reader, which is most of them. Not acceptable as the final
  state; possibly acceptable as a stopgap demo.

### 4.4 The OAuth 2.0 surface is not OIDC

From the [Guia rápido de utilização do
OAuth2](https://amagovpt.github.io/doc-AUTENTICACAO/OAuth2/Guia%20r%C3%A1pido%20de%20utiliza%C3%A7%C3%A3o%20do%20OAuth2.pdf):

- It is the **implicit grant** (`response_type=token`); the token comes back in the URL fragment of
  `/OAuth/Authorized#access_token=...`.
- The citizen authenticates **with CMD** ("O utilizador irá ser redirecionado para a CMD de forma a
  autenticar-se com as suas credenciais"). There is no CC tab on this path.
- Attributes are then fetched in two steps: `POST /OAuthResourceServer/Api/AttributeManager` with
  `{"token": ..., "attributesName": [...]}` returns a new token plus an `authenticationContextId`;
  `GET .../AttributeManager?token=...&authenticationContextId=...` returns `[{"name": ..., "value":
  ...}]`. Attributes still being resolved come back `null`; the caller must retry, at most once per
  second, for up to 60 seconds.
- The requested attributes are the `scope`, space-separated, using the same attribute URIs.

Why Keycloak cannot broker this: the OIDC identity provider "must support the Authorization Code Flow"
(Server Administration Guide, "OpenID Connect v1.0 identity providers"), while this is implicit; and
there is no discovery document, no `jwks_uri` and no standard `userinfo` response. Integrating it
means writing an SP by hand — more work than the SAML option, for less (CMD only, no CC).

### 4.5 The attributes we need

Names are from
[`Atributos.xlsx`](https://github.com/amagovpt/doc-AUTENTICACAO/blob/main/Atributos%20no%20Autentica%C3%A7%C3%A3o.Gov/Atributos.xlsx),
which is the current list ("A lista atualizada de atributos é distribuída em conjunto com este
documento", Manual §13).

| Attribute URI | Name | Available with | Notes |
| --- | --- | --- | --- |
| `http://interop.gov.pt/MDC/Cidadao/NIC` | NIC | CC / CMD | Mandatory for Portuguese citizens; **empty for foreigners** |
| `http://interop.gov.pt/MDC/Cidadao/NomeCompleto` | Nome completo | CC / CMD | |
| `http://interop.gov.pt/MDC/Cidadao/NomeProprio` / `NomeApelido` | First / last name | CC / CMD | If we prefer to compose the name |
| `http://interop.gov.pt/MDC/Cidadao/NIF` | NIF | CC / CMD | Needed only if we match against `owners.nif` — see §5 |
| `http://interop.gov.pt/MDC/Cidadao/CorreioElectronico` | E-mail | **CMD only** | "Nem todos os cidadãos com CMD têm informação de correio eletrónico" |
| `http://interop.gov.pt/MDC/Cidadao/NumeroTelemovel` | Mobile | CMD only | With country prefix |
| `DocType`, `DocNationality`, `DocNumber` | Document | CMD only | The minimum set for a **foreign** citizen, in place of NIC |
| `http://eidas.europa.eu/attributes/naturalperson/PersonIdentifier` | eIDAS id | eIDAS | For EU citizens authenticating through eIDAS |

Rules that matter when composing the request:

- The minimum set is `NIC` for a Portuguese citizen, or `DocType` + `DocNationality` + `DocNumber`
  for a foreign citizen. Asking for both is the only way to accept everyone in one request
  (Atributos.xlsx, sheet 4).
- "Não é possível misturar atributos de diferentes mecanismos de autenticação" — CC-only attributes
  come back empty on a CMD login and vice versa. Ask only for what both mechanisms provide.
- Everything else in the list (photo, parents' names, address, NISS, NSNS, academic degree) is
  available and must **not** be requested. Data minimisation is both a legal duty and a way to keep
  the consent screen short enough that people actually accept.

## 5. Mapping to `users`

`users` today: `external_id` (unique, "Id in IdP (Keycloak)"), `name`, `email` (unique, **not null**),
`role`, and one of `owner_id` / `maintenance_company_id` / `inspection_company_id`.

| FA attribute | Column | Notes |
| --- | --- | --- |
| `NIC` | new `users.nic` (unique, nullable) | The stable civil identifier. Store it; do not use it as the primary key. |
| — | `users.external_id` | Keep it as the Keycloak subject (`sub`). |
| `NomeCompleto` | `users.name` | Overwrite on each login, or import once. |
| `CorreioElectronico` | `users.email` | Optional and unreliable — see below. |
| `NIF` | nothing, used only for matching | See "linking" below. |

**Why not `external_id = NIC`.** It is tempting: the NIC never changes and survives a Keycloak
rebuild. But `external_id` is documented as the IdP subject and a Keycloak `sub` is what the token
actually carries. Keeping `sub` there and putting the NIC in its own column gives both: the token
lookup stays a one-column index, and if the realm is ever rebuilt the NIC lets us re-link the rows
instead of orphaning every owner. The NIC is personal data, so the column needs the same protection
as the rest of `users`.

**Email is the hard part.** The FA returns an e-mail only on CMD logins, and only for citizens who
registered one; the attribute list says so explicitly. And `users.email` is `NOT NULL` and `UNIQUE`,
so an owner without an e-mail cannot be inserted at all. Three honest options:

1. **Make `users.email` nullable** for owners (model + Alembic migration + `schema.dbml`, the three
   changes AGENTS.md requires), and treat a missing e-mail as "contact through the portal only".
   Correct, but it touches every place that assumes an address — the reminders in `api/reminders/`
   send to `owners.email`, not `users.email`, which softens the blow.
2. **Fall back to `owners.email`**, which is mandatory and already curated by the CMA. This works
   when the citizen logging in *is* the owner: match `owners.nif` against the `NIF` attribute and
   copy the address across. It does **not** work for a condominium or a company, where the citizen
   is a representative and the NIF belongs to the legal person.
3. **Ask for the e-mail once**, in a Keycloak "review profile" step or an Elevate onboarding screen,
   and verify it. Only this option handles condominiums properly — and it needs a table that does not
   exist yet (`owners` has no notion of representatives).

Recommendation: (1) plus (3). Do not silently invent addresses such as `nic@elevate.invalid`; they
leak into logs, bounces and the mail relay.

**Linking to the `owners` row is an open design question.** Today `User.owner_id` is filled by the
seed and by nothing else. With the NIC we can identify the person but not the elevator portfolio,
because `owners` is keyed by NIF and a condominium's NIF is not the administrator's. Until the
`owners` model grows a representative link, the first login of a real owner has to end in a "we could
not find your elevators, the municipality will contact you" state — which is acceptable for a pilot
and unacceptable for launch.

## 6. What the municipality must request from ARTE, and what could block us

### 6.1 The sequence

1. **Ask for integration.** Fill the "Solicitar adesão" form at
   [autenticacao.gov.pt/integracao-entidade](https://www.autenticacao.gov.pt/integracao-entidade).
   It returns a request number by e-mail. Then send the completed protocol, in editable format, to
   `eid@arte.gov.pt` "mencionando o número do pedido de adesão" (same page). The general integration
   page also takes questions at the same address
   ([Integrar com o
   Autenticação.gov](https://www.autenticacao.gov.pt/web/guest/integrar-com-o-autenticacao-gov)).
2. **Sign the protocol.** For a public entity requesting authentication only, the template is
   `ARTE_Protocolo_CMD_Autenticação_Públicos_.docx` (the README in `protocolos_minutas` explains
   which template fits which case). It is signed with a qualified digital signature, valid for one
   year and automatically renewed, and names a DPO on each side. Protocol matters go to
   `protocolos@arte.gov.pt`, data protection to `dpo@arte.gov.pt`.
3. **Generate a key pair and a CSR**, one per environment, and keep the private key. ARTE returns an
   X.509 certificate signed from that CSR, plus the certificate chain used to validate its own
   responses.
4. **Fill the technical form** for pre-production and then for production
   (`DEVOLVER PREENCHIDO - Autenticacao Gov - PRÉ-PRODUÇÃO.xlsx`). It asks for: entity name,
   acronym, nature, responsible person and technical responsible, a **team** e-mail for technical
   notifications (not a personal one), phone, Issuer / portal identifier, ProviderName (the text the
   citizen sees), and the logout method — static URL or dynamic in the request.
5. **Agree the ACS URL by e-mail.** It is not on the form, and without it the FA has nowhere to post
   the assertion. For Keycloak: `https://<host>/realms/elevate/broker/autenticacao-gov/endpoint`.
6. **Test in pre-production.** The documentation explains how to read test Cartão de Cidadão cards
   ("Nota Explicativa para ler Cartões de Cidadão de testes",
   [Documentos](https://www.autenticacao.gov.pt/web/guest/documentos)); ask ARTE for a card. Expect a
   real card and a reader to be needed for the CC path even in pre-production.
7. **Go to production** as a second, separate configuration with its own CSR and certificate.

The protocol also requires the entity to ask ARTE "com uma antecedência de 5 dias" before starting to
use the CMD on a given site, and to give 30 days' notice before stopping. Those are operational
niceties once the protocol exists.

### 6.2 Cost

Free. Clause 4 of the protocol: "A implementação e utilização da autenticação através da Chave Móvel
Digital não tem qualquer custo para o Segundo Outorgante". [Portaria n.º 77/2018,
art. 11.º/2](https://diariodarepublica.pt/dr/detalhe/portaria/77-2018-114880292) says public entities
sign the protocol "isento de custos"; private entities pay the fees in the annex (art. 11.º/3–4).
The citizen never pays (art. 11.º/1).

### 6.3 What could block us

| Risk | Why it bites | Mitigation |
| --- | --- | --- |
| **The extension problem (§4.3)** | Without `FAAALevel` the login is CC-only, so most owners cannot enter | Settle it with ARTE before building anything; it decides the whole design |
| Who signs the protocol | It is a contract with a state agency, signed with a qualified signature | Confirm with the CMA which organ binds the municipality; not publicly documented |
| Lead time | Not publicly documented — confirm with ARTE | Start the request now, in parallel with development |
| ACS URL and attribute set are agreed informally | Neither is on the form; a mismatch produces an opaque SAML error | Put both in the technical e-mail and keep the thread |
| A reader and a test card are needed | Nobody can test the CC path from a laptop | One reader and one test card for the team; use CMD for the everyday demo |
| Key rotation | The realm key pair doubles as the SAML signing key | Document the rotation, and keep the ARTE certificate importable |
| Support load | "Não consigo entrar" becomes a municipal helpdesk ticket | A clear page explaining CC vs CMD and how to activate a CMD, with links |

## 7. Legal and privacy notes

**Legal basis.** The CMD is created by [Lei n.º 37/2014, de 26 de
junho](https://diariodarepublica.pt/dr/detalhe/lei/37-2014-25345579) as a "sistema alternativo e
voluntário de autenticação segura em sítios na Internet, mediante acordo celebrado com a ARTE"
(protocol preamble, recital a). [Portaria n.º 77/2018,
art. 11.º/2](https://diariodarepublica.pt/dr/detalhe/portaria/77-2018-114880292): "As entidades
públicas devem privilegiar a utilização do Cartão de Cidadão e da CMD como modo de autenticação dos
cidadãos nos respetivos sistemas e sítios na Internet". That is a duty to prefer, not an obligation
to use it exclusively.

[Decreto-Lei n.º 49/2024, de 8 de agosto](https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/legislacao/diplomas_legislativos/Documents/Decreto_Lei_49_2024.pdf)
goes further: art. 5.º/1 requires the use of "autenticação.gov, nomeadamente o cartão de cidadão e
chave móvel digital" for digital services, and art. 7.º/3 forbids public entities from implementing
"métodos de autenticação próprios, que não o cartão de cidadão e a chave móvel digital". But its
scope, in art. 1.º/1, is "administração pública direta e indireta do Estado" — a município is local
administration, not state administration. **Whether DL 49/2024 binds the CMA is a legal question for
the CMA, not something to assume.** The direction of travel is unambiguous either way, which is the
practical argument for this integration.

**Who is the controller.** Two controllers, two purposes:
- ARTE is "a entidade responsável pelo tratamento dos dados pessoais, bem como pela gestão e
  segurança da infraestrutura tecnológica que suporta a Chave Móvel Digital" (Lei 37/2014, art. 2.º/8,
  quoted in recital c of the protocol).
- The CMA is the controller of everything Elevate does with the data afterwards. Clause 6 of the
  protocol puts GDPR and Lei n.º 58/2019
  compliance on each party for its own processing, and obliges the CMA to respect the purpose for
  which the consultation was authorised, not to pass the data to third parties except under a legal
  duty, and to apply appropriate security measures. Each side names a DPO.

**What we may keep, and for how long.**
- [Portaria 77/2018, art. 12.º/1](https://diariodarepublica.pt/dr/detalhe/portaria/77-2018-114880292):
  the record of concrete interactions between citizens and services is kept **only in the service's
  own systems** — i.e. in Elevate, not at ARTE.
- Art. 12.º/2: "O registo das autenticações através da CMD é eliminado no prazo de um ano após a
  respetiva ocorrência." Art. 12.º/4 gives the citizen a view of their own authentication history.
- So Elevate needs an explicit retention rule for its own authentication trail (who logged in, when,
  from where), no longer than the spirit of that one-year limit, and it must be enforceable, not
  aspirational. `users.created_at` exists; an audit table does not.
- **Never log tokens, assertions or attribute values.** The access token is a bearer credential; the
  assertion carries the NIC. Both are personal data and both are credentials-adjacent.

**Data minimisation as a design rule.** Request `NIC` + `NomeCompleto` (+ `NIF` only if we match
against `owners`), and nothing else. The citizen sees the list and can refuse items, so a long list
also costs conversions.

**eIDAS.** [Regulation (EU) n.º 910/2014](https://eur-lex.europa.eu/eli/reg/2014/910/oj) is the
cross-border framework; [Regulation (EU) 2024/1183](https://eur-lex.europa.eu/eli/reg/2024/1183/oj)
adds the EUDI Wallet. The FA already exposes eIDAS attributes (§4.5), so a non-Portuguese EU citizen
can authenticate through the same integration. The wallet itself is a later story; the attribute list
already carries `PersonIdentifier`, family name, given name, date of birth, address and gender.

## 8. Options considered

| Option | Effort | Risk | Verdict |
| --- | --- | --- | --- |
| **(a) FA as a SAML IdP, brokered by Keycloak** | Config in Keycloak; protocol + CSR + ACS agreement with ARTE; one open question on the extensions (§4.3) | Medium: depends on ARTE's answer; SAML debugging is unforgiving | **Recommended.** Keeps Elevate on plain OIDC, covers CC and CMD, and is the option ARTE documents and supports |
| (b) FA's OAuth2 attribute API, called directly | A custom SP: implicit flow, fragment parsing, two-step attribute API, polling and retries | High for a small team; CMD only, no CC; bypasses Keycloak | No. Less coverage for more code |
| (c) eIDAS or EUDI Wallet, directly | Notifications, trust lists, wallet integration | Very high today, and redundant: the FA already federates eIDAS | No, for now. Revisit when the wallet is the norm |
| (d) Local Keycloak accounts, CMD later | Small: Keycloak users, invitation flow, password reset | The CMA vouches for an identity it did not verify; account sharing; support load | Only as the fallback for citizens who cannot use CC or CMD, and as the demo vehicle |

The recommendation is (a) for the mainstream path, with (d) as a deliberately narrow fallback, and
(b) and (c) recorded as rejected. CMA staff are expected to use the municipal Microsoft identity
(Entra ID) instead, in the same realm; that integration is planned in [EntraId.md](EntraId.md).

## 9. Phased plan

**Phase 0 — demo, before any accreditation.** No code, no ARTE.
1. Keycloak realm `elevate`, one OIDC client for the SPA (public, PKCE) and one for the backend.
2. A second realm in the same Keycloak, `autenticacao-gov-mock`, configured as a **SAML identity
   provider** of `elevate`. It emits `http://interop.gov.pt/MDC/Cidadao/NIC` and `NomeCompleto` as
   attributes, exactly like the FA. Two test users, `seed-owner` with a NIC and one foreign citizen
   with `DocNumber`.
3. Map those attributes into the Keycloak user and into a claim.
4. Verify: an owner logs in through the mock IdP and lands on `/painel` as `proprietario`; killing
   the Keycloak session logs them out. Swapping the mock for the real FA must later be a change of
   three fields (SSO URL, validating certificate, entity ID) plus the extensions question.

**Phase 1 — real OIDC in Elevate, still local accounts.** Independent of ARTE.
1. `get_current_user` validates the `Authorization: Bearer` token against the realm JWKS, checks
   `iss`/`aud`/`exp`, and looks the user up by `sub`. `X-User-Id` goes away; tests move to a signed
   token fixture.
2. Frontend: replace the role selector in `shared/api/client.ts` with the token; read the role from a
   claim. This is the invasive part — `api(path, role)` is called from every feature, and the
   "Perfil de demonstração" selector disappears.
3. Verify: the whole test suite passes with tokens, and no route can be reached without one.

**Phase 2 — pre-production, after the protocol.**
1. Import the ARTE certificate as the realm's SAML signing key; configure the SAML IdP with the
   pre-production endpoint, entity ID and validating certificate.
2. Settle the extensions question (§4.3) and implement only what is still missing.
3. Verify: a real CC and a real CMD both log in; the NIC arrives in the token; a refused attribute
   produces a comprehensible error, not a blank page.

**Phase 3 — production and the fallback.**
1. Separate CSR, certificate and configuration; production URLs; monitoring on the broker.
2. Decide and build the invitation fallback for owners who cannot use CC or CMD (§2.4), and the
   representative link in `owners` (§5).
3. Verify: an owner with no CMD can still be onboarded, and the audit trail has a retention rule.

## 10. Open questions

**For ARTE:**
1. Can the attribute set and the minimum assurance level (3) be fixed in the SP registration, so that
   an `AuthnRequest` without the `fa:RequestedAttributes` and `fa:FAAALevel` extensions is served
   correctly? This is the question that decides the architecture (§4.3).
2. What is the current `Issuer` value in the assertion, for `Identity Provider Entity ID` validation?
   The published example still says `https://autenticacao.cartaodecidadao.pt` (2011).
3. How is the ACS URL registered — is e-mail enough, or is there a form field we are missing?
4. Are the production OAuth endpoints the same paths as pre-production? (We only use SAML, but the
   answer dates the documentation.)
5. Is "Autenticação Simples" (level 1–2) still available to new integrations, or has it been retired?
   The current login page shows only citizen and foreigner options.
6. What is the expected lead time from the protocol request to a working pre-production
   configuration?
7. Do the 2022 technical manuals (v1.5.9) still match the platform after the new Cartão de Cidadão
   (2024) and the ARTE reorganisation? Which document is authoritative today?

**For the CMA:**
1. Which organ signs the protocol, and does it need a Câmara deliberation first?
2. Does DL 49/2024 apply to a município? (Legal service.)
3. Who is the CMA's DPO for Clause 6, and who is the technical contact for ARTE notifications?
4. Is there a card reader and a test card available for the team, and can one be bought?
5. How will owners who cannot use CC or CMD be onboarded — is an invitation from the municipality
   acceptable, and who sends it?
6. Is there a record of condominium representatives anywhere (MyDoc, the licensing process, the
   `owners` table), or does Elevate have to create one?

**For the team:**
1. Do we accept a nullable `users.email`, and who owns the migration and the `schema.dbml` change?
2. Do we store the NIC in `users`, and who approves that addition to the personal-data inventory?
3. What is the retention rule for the authentication trail, and where is it written down?

## 11. Sources

| URL | Used for |
| --- | --- |
| https://www.autenticacao.gov.pt/web/guest/integrar-com-o-autenticacao-gov | Integration is open to public and private entities; must be protocoled with ARTE; `eid@arte.gov.pt`; the four integration services |
| https://www.autenticacao.gov.pt/integracao-entidade (and `/en/integracao-entidade`) | "Solicitar adesão" form; request number; protocol sent in editable format to `eid@arte.gov.pt` |
| https://amagovpt.github.io/doc-AUTENTICACAO/ | The FA offers authentication "sobre SAML e OAuth"; the documentation layout (SAML / OAuth / attributes / protocol templates) |
| https://github.com/amagovpt/doc-AUTENTICACAO | Repository structure; current protocol templates dated November 2026 |
| https://amagovpt.github.io/doc-AUTENTICACAO/Autentica%C3%A7%C3%A3o.Gov_CMD%20-%20Manual%20de%20Integra%C3%A7%C3%A3o.pdf | Manual v1.5.9 (Nov 2022): SAML POST binding, signed messages, §9 assurance levels, §10 presentation policy, §12.1 configuration, endpoints, assertion shape, NameID note, QR flow, logout |
| https://amagovpt.github.io/doc-AUTENTICACAO/OAuth2/Guia%20r%C3%A1pido%20de%20utiliza%C3%A7%C3%A3o%20do%20OAuth2.pdf | OAuth2 implicit grant; `AskAuthorization`, `Authorized`, `AttributeManager`; two-step attributes; 1 req/s and 60 s limits; scope URIs; `authentication_level`, `hidden_tabs` |
| https://github.com/amagovpt/doc-AUTENTICACAO/blob/main/SAML/PR%C3%89-PRODU%C3%87%C3%83O/LER%20PRIMEIRO%20-%20INFORMA%C3%87%C3%83O%20NECESS%C3%81RIA%20-%20SAML%20-%20PR%C3%89-PRODU%C3%87%C3%83O.pdf | SAML registration inputs: CSR, Issuer, ProviderName, logout method, technical team e-mail; pre-production endpoint |
| https://github.com/amagovpt/doc-AUTENTICACAO/blob/main/OAuth2/PR%C3%89-PRODU%C3%87%C3%83O/LER%20PRIMEIRO%20-%20INFORMA%C3%87%C3%83O%20NECESS%C3%81RIA%20-%20OAUTH%20-%20PR%C3%89-PRODU%C3%87%C3%83O.pdf | OAuth registration inputs: Issuer, ProviderName, redirect domain, technical e-mail |
| https://github.com/amagovpt/doc-AUTENTICACAO/blob/main/SAML/Certificados%20SAML/README.md | `.p7b` signing certificates and their SHA-1 thumbprints, per environment |
| https://github.com/amagovpt/doc-AUTENTICACAO/blob/main/Atributos%20no%20Autentica%C3%A7%C3%A3o.Gov/Atributos.xlsx | Attribute identifiers, availability per mechanism, e-mail only on CMD and not for everyone, minimum attribute sets, no mixing mechanisms, eIDAS attributes |
| https://github.com/amagovpt/doc-AUTENTICACAO/blob/main/protocolos_minutas/ARTE_Protocolo_CMD_Autentica%C3%A7%C3%A3o_P%C3%BAblicos_.docx | Protocol: legal recitals, free of cost, obligations, GDPR clauses, DPO addresses, one-year term, 5/30-day notices |
| https://github.com/amagovpt/doc-AUTENTICACAO/tree/main/protocolos_minutas | Which protocol template to use (authentication only vs with signature; public vs private) |
| https://www.autenticacao.gov.pt/web/guest/outros-meios | Username/password, social networks and eIDAS are "other means", for services where only the e-mail matters |
| https://www.autenticacao.gov.pt/web/guest/chave-movel-digital/autenticacao | CMD flow: PIN + code by SMS, app, e-mail or QR; biometrics in the gov.pt app |
| https://www.autenticacao.gov.pt/web/guest/cmd-pedido-chave | CMD activation channels, including the app with face capture (no card reader) and in-person counters |
| https://www.autenticacao.gov.pt/web/guest/documentos | Manuals list, including the note on testing with test Cartão de Cidadão cards |
| https://www.autenticacao.gov.pt/web/guest/entidades-aderentes | List of adhering entities (context only) |
| https://www.arte.gov.pt/ | ARTE as the current name of the agency; © 2026 notice |
| https://diariodarepublica.pt/dr/detalhe/lei/37-2014-25345579 | Lei n.º 37/2014 (CMD); the page did not render for us, so article numbers are quoted from the protocol recitals |
| https://diariodarepublica.pt/dr/detalhe/portaria/77-2018-114880292 | Portaria n.º 77/2018, art. 11.º (free for public entities, duty to privilege CC/CMD, fees for private entities) and art. 12.º (retention) |
| https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/legislacao/diplomas_legislativos/Documents/Portaria_77_2018.pdf | Readable copy of the same Portaria, used for the exact wording of art. 11.º and 12.º |
| https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/legislacao/diplomas_legislativos/Documents/Decreto_Lei_49_2024.pdf | DL n.º 49/2024, art. 1.º (scope), 5.º/1 and 7.º/3 (mandatory use of autenticação.gov, ban on own methods) |
| https://www.keycloak.org/docs/26.8.2/server_admin/ | Keycloak 26.8.2: SAML v2.0 identity provider settings, OIDC provider requires authorization code flow, attribute mappers, first-login flow, realm key import |
| https://github.com/keycloak/keycloak/blob/main/services/src/main/java/org/keycloak/broker/saml/SAMLIdentityProvider.java | Confirms the brokered `AuthnRequest` has no hook for custom extensions (checked December 2026) |
| https://github.com/orgs/amagovpt/repositories | No Keycloak provider published by AMA/ARTE |
| https://eur-lex.europa.eu/eli/reg/2014/910/oj | eIDAS Regulation (EU) 910/2014 |
| https://eur-lex.europa.eu/eli/reg/2024/1183/oj | eIDAS 2 / EUDI Wallet Regulation (EU) 2024/1183 |
| https://autenticacao.gov.pt/.well-known/openid-configuration and the pre-production equivalent | 404 on both — the platform is not an OIDC provider (checked December 2026) |
| https://autenticacao.gov.pt/fa/Default.aspx and `/OAuth/AskAuthorization`, `/OAuthResourceServer/Api/AttributeManager` (and pre-production) | Reachability of the documented endpoints (December 2026) |
