# Microsoft Entra ID for CMA staff

Researched in December 2026, sources checked on 10/12/2026. Microsoft documents are cited with
the page they came from; the [sources](#sources) list has every URL and what it supported.

The user wrote "microsoft entre": **Microsoft Entra ID**, the new name of Azure Active Directory
since 2023 ([pricing FAQ](https://www.microsoft.com/en-us/security/business/microsoft-entra-pricing)).
Entra **External ID** is a different product, for customers of an app, and is not what staff
sign-in needs.

## Summary

- **What it is for.** CMA employees sign in to Elevate with the municipal Microsoft account they
  already use for e-mail and Teams. The maintenance company and the inspection company can sign in
  the same way as guests of the CMA tenant (§6). Owners keep Autenticação.gov
  ([Keycloak.md](Keycloak.md)).
- **Is it easy?** Yes — the Entra half is **configuration only**. One app registration in CMA's
  tenant, one identity provider in Keycloak, two mappers, one button on the login page. No code in
  the backend beyond the `get_current_user` change that
  [ARCHITECTURE.md](ARCHITECTURE.md#authentication-provisional) already plans, and no new table.
- **What is not easy** is not technical: CMA's tenant, an administrator who will grant consent, and
  the decision of which group (or app role) means which Elevate role. Those are the hard
  dependencies and they are all on CMA's side.
- **What CMA must provide.** The tenant ID; an administrator who can register the app *and* grant
  tenant-wide consent (often two different people); confirmation of the license tier; the list of
  Conditional Access policies that cover this app; and the answer to whether the maintenance and
  inspection staff are CMA accounts or guests (§10).

## How an employee logs in

1. The employee opens Elevate and presses **Entrar como trabalhador municipal**.
2. The frontend sends the browser to Keycloak's authorization endpoint with
   `kc_idp_hint=entra`, which skips the Keycloak login page
   ([Keycloak, client-suggested IdP](https://www.keycloak.org/docs/latest/server_admin/#_client_suggested_idp)).
3. Keycloak redirects to Entra's `/authorize` endpoint for CMA's tenant.
4. Entra authenticates the employee: password, then whatever CMA's policies require — MFA,
   a compliant device, a trusted network (§6).
5. Entra redirects back to Keycloak's broker endpoint with an authorization code.
6. Keycloak, server-side, exchanges the code at Entra's token endpoint. This is where the client
   secret (or the certificate) is used; the browser never sees it.
7. Keycloak validates the ID token signature against Entra's JWKS and the `iss` claim against the
   issuer configured for the identity provider.
8. Keycloak's **first broker login** flow runs once per user: it creates a realm user from the
   claims (`name`, `email`, and the identifier that becomes `users.external_id`) and records the
   link to the Entra account. Later logins reuse that link.
9. Keycloak issues its own code to the Elevate client. The app gets a Keycloak token, not an Entra
   token.
10. The backend validates that token with Keycloak's JWKS and finds the row in `users` by
    `external_id`. `users.role` decides what the person may do; `require_role` does not change.

## Architecture

```
browser ──1──▶ Elevate frontend
   │                 │
   │                 └─2─▶ Keycloak /realms/elevate/protocol/openid-connect/auth?kc_idp_hint=entra
   │                              │
   │                              └─3─▶ login.microsoftonline.com/<tenant>/oauth2/v2.0/authorize
   │                                            │  (password, MFA, Conditional Access)
   │                              ┌─5─◀─────────┘
   │                              ▼
   │                        Keycloak broker: /realms/elevate/broker/entra/endpoint
   │                              │  6. code → token (server-to-server, secret/certificate)
   │                              │  7. validate signature (JWKS) and issuer
   │                              │  8. first broker login → realm user
   │                              └─9─▶ Keycloak token, sub = Keycloak user id
   └─────────10──────────────────────────────────▶ backend (validates with Keycloak JWKS)
```

Two boundaries matter:

- **The backend never sees an Entra token.** It only ever validates a token signed by Keycloak. So
  no CMA policy, claim shape or Entra endpoint can break `get_current_user`; they can only break
  the sign-in at step 4. This is the reason the blast radius of §6 is small.
- **Keycloak is the only party that talks to Entra.** It needs outbound HTTPS to
  `login.microsoftonline.com`, and Entra needs to reach Keycloak's public redirect URI. Both are
  network facts to confirm with CMA, not code.

## Configuration details

### App registration

Create it in CMA's tenant (**Entra ID → App registrations → New registration**), not in a tenant of
ours: an application object cannot be moved between tenants
([register an app](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app)).

| Setting | Value | Why |
| --- | --- | --- |
| Name | `Elevate` | Shown on the consent screen; the employee sees it |
| Supported account types | **Accounts in this organizational directory only** (single tenant) | One instance serves one municipality, and each has its own tenant ([single vs multi-tenant](https://learn.microsoft.com/en-us/entra/identity-platform/single-and-multi-tenant-apps)). Multi-tenant would let any Entra tenant in and make the issuer vary per user |
| Platform | **Web** | The code is redeemed by Keycloak's server, not by the browser ([redirect URI guidance](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url)) |
| Redirect URI | `https://<keycloak-host>/realms/elevate/broker/entra/endpoint` | Keycloak builds it from the identity provider's alias ([alias field](https://www.keycloak.org/docs/latest/server_admin/#_general-idp-config)); the admin console shows the exact value to copy |
| Scopes | `openid profile email` | `openid` is required; `profile` carries `name` and `oid`; `email` carries the address |
| Credential | Client secret now, certificate before production (see *Credentials* below) | |
| ID tokens | Issued with the Web platform (authorization code flow); no implicit grant | |

Nothing else: **no Microsoft Graph permission is needed**. Elevate reads claims from the token, so
there is no `User.Read.All` and no `Group.Read.All` to justify.

Two checks that are easy to miss and produce confusing failures:

- **Enterprise app → Properties → "Assignment required?"** If it is `Yes`, only users and groups
  assigned to the app can sign in; everyone else gets `AADSTS50105`
  ([assign users and groups](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/assign-user-or-group-access-portal)).
- **User consent settings.** If CMA has disabled user consent, the `openid`/`profile`/`email`
  scopes must be admin-consented or the user gets a consent error
  ([configure user consent](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-user-consent)).

### Who grants admin consent

| Task | Minimum role |
| --- | --- |
| Register the app | Application Developer ([quickstart](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app)) |
| Grant tenant-wide consent | Cloud Application Administrator or Application Administrator; Privileged Role Administrator for Graph app roles ([grant admin consent](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent)) |

The two roles are not the same, so the person who creates the app may not be able to consent to it.
The consent URL is
`https://login.microsoftonline.com/<tenant-id>/adminconsent?client_id=<client-id>`, which is also the
simplest thing to send CMA.

### Endpoints

All under the tenant-scoped authority `https://login.microsoftonline.com/<tenant-id>/v2.0`
([OIDC endpoints](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc)):

| What | URL |
| --- | --- |
| Issuer (`iss`) | `https://login.microsoftonline.com/<tenant-id>/v2.0` |
| Discovery | `https://login.microsoftonline.com/<tenant-id>/v2.0/.well-known/openid-configuration` |
| Authorization | `https://login.microsoftonline.com/<tenant-id>/oauth2/v2.0/authorize` |
| Token | `https://login.microsoftonline.com/<tenant-id>/oauth2/v2.0/token` |
| JWKS | `https://login.microsoftonline.com/<tenant-id>/discovery/v2.0/keys` |
| Logout | `https://login.microsoftonline.com/<tenant-id>/oauth2/v2.0/logout` |
| UserInfo | `https://graph.microsoft.com/oidc/userinfo` — not used, see below |

Use the tenant ID, never `common`: the issuer in the metadata is tenant-scoped
(`"issuer":"https://login.microsoftonline.com/{tenantid}/v2.0"`, read from the live discovery
document), and Keycloak validates `Issuer` as an exact string.

### Keycloak identity provider

**Identity Providers → Add provider → OpenID Connect v1.0**
([field reference](https://www.keycloak.org/docs/latest/server_admin/#_identity_broker_oidc)):

| Field | Value |
| --- | --- |
| Alias | `entra` (this is what `kc_idp_hint` and the redirect URI use) |
| Enabled | On |
| Client ID | Application (client) ID |
| Client authentication | *Client secret sent as basic auth* now, *JWT signed with private key* later |
| Client secret | the secret value |
| Authorization URL | `.../<tenant-id>/oauth2/v2.0/authorize` |
| Token URL | `.../<tenant-id>/oauth2/v2.0/token` |
| Logout URL | `.../<tenant-id>/oauth2/v2.0/logout` |
| Backchannel Logout | **Off** — the metadata advertises front-channel logout only |
| User Info URL | **empty** — see below |
| Issuer | `https://login.microsoftonline.com/<tenant-id>/v2.0` |
| Default Scopes | `openid profile email` |
| Validate Signatures | On |
| Use JWKS URL | On, URL `.../<tenant-id>/discovery/v2.0/keys` |
| First Login Flow | `first broker login` (default) |
| Sync Mode | `force` if name and e-mail should follow CMA's directory, `import` to freeze them |
| Verify essential claim | optional belt and braces: claim `tid`, value CMA's tenant ID |

**Leave the User Info URL empty.** Microsoft's UserInfo endpoint "can't be customized" and returns
only `sub`, `name`, `family_name`, `given_name`, `picture` and `email`
([UserInfo](https://learn.microsoft.com/en-us/entra/identity-platform/userinfo)). Nothing we need
comes from it, and Keycloak *replaces* the brokered id with the UserInfo `sub` when the URL is set,
so enabling it changes the identity that Keycloak stores. One source of claims is simpler to reason
about.

Do not use the built-in **Microsoft** social provider for this. It exists
([Keycloak social providers](https://www.keycloak.org/docs/latest/server_admin/#_microsoft)), but the
generic OpenID Connect provider is the one that lets us pin the tenant issuer, point at the tenant's
JWKS and set the logout URL.

### Claims

| Claim | Comes from | Used for |
| --- | --- | --- |
| `sub` | ID token | Keycloak's brokered identity id (see §5) |
| `oid` | ID token, needs `profile` | The stable identifier we want in `users.external_id` |
| `tid` | ID token | Which tenant issued it; useful as an essential-claim check |
| `name` | ID token, needs `profile` | `users.name` |
| `email` | ID token; `email` scope or the optional claim | `users.email`; never for authorization |
| `groups` | **not present by default** | see *The `groups` problem* below |
| `roles` | only if app roles are defined and assigned | alternative to `groups` |

Microsoft is explicit that `email` and `name` are mutable and must not be used to identify a user:
"Your application mustn't use human-readable data to identify a user"
([ID token claims](https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference)).

### The `groups` problem

The `groups` claim is **not in the token by default**. It has to be added per application
(**Token configuration → Add groups claim**, tick the **ID** token type) or with
`"groupMembershipClaims"` in the manifest
([configure optional claims](https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims)).

If it is added, three caveats apply
([group claims](https://learn.microsoft.com/en-us/entra/identity/hybrid/connect/how-to-connect-fed-group-claims)):

- **Values are object IDs, not names.** The only exceptions are groups synchronized from an
  on-premises Active Directory, which can emit `sAMAccountName` or a SID, and cloud-only groups,
  whose display name can be emitted only in the *groups assigned to the application* mode. A group
  created in Entra ID has no `sAMAccountName` at all.
- **There is a limit of 200 groups for a JWT** (150 for SAML). Above it, the claim is **dropped
  entirely** and replaced by `_claim_names`/`_claim_sources` pointing at Microsoft Graph. This is
  the *group overage* claim. Keycloak reads claims; it does not call Microsoft Graph, so above the
  limit the role mapping silently produces nothing and the user signs in with no role. Municipal
  directories with nested groups reach 200 more easily than one expects.
- **Nested groups are included**, which makes the count grow faster than the visible membership.

Microsoft's own recommendation, for new applications, is to use **app roles instead of groups**:
they "limit the amount of information that needs to go into the token", and "an app using groups for
authorization will break in the next tenant as both the group ID and name could be different. An app
using app roles remains safe"
([app roles](https://learn.microsoft.com/en-us/entra/identity-platform/howto-add-app-roles-in-apps)).
For a product deployed once per municipality, that second sentence is the decisive one.

**Recommendation: app roles, not groups.** Declare one app role per Elevate role
(`municipal_manager`, `urban_planning`, `maintenance`, `inspection`; `owner` never comes from
Entra), assign CMA's existing security groups to those roles in **Enterprise apps → Users and
groups**, and the token carries `roles` in the ID token
([app roles in the ID token](https://learn.microsoft.com/en-us/entra/identity-platform/howto-add-app-roles-in-apps)).
The claim is small, named after our roles rather than after GUIDs, and immune to the overage limit.

If CMA insists on `groups`, use *Groups assigned to the application* rather than *All groups*: it is
the documented answer to the limit and it excludes nested groups.

Either way, the claim is then turned into a Keycloak role with the broker mapper that maps a claim
value to a realm role (Keycloak ships `AdvancedClaimToRoleMapper`; the console labels it *Advanced
Claim to Role*), or into a user attribute with the *Attribute Importer*
([IdP mappers](https://www.keycloak.org/docs/latest/server_admin/#_mappers)). The resulting realm
role appears in the token under `realm_access.roles`, which is where the backend could read it —
but §5 explains why it should not have to.

### Credentials: secret now, certificate later

- **Now:** a client secret, 24 months maximum lifetime
  ([add credentials](https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials)).
  Fine for development and the first integration.
- **Production:** a certificate, which Microsoft recommends over a secret "before moving the
  application to a production environment". Keycloak's *JWT signed with private key* client
  authentication does exactly this: it signs a client assertion with the realm key, and Entra's
  metadata lists `private_key_jwt` as a supported method (live discovery document). The realm key
  then has to be rotated on a schedule Keycloak can enforce and Entra can be told about.
- **Not federated credentials.** They exist so that workloads outside Azure — GitHub Actions,
  Kubernetes — can get tokens without a secret, not so a user-facing web app can authenticate a
  person. There is no user in that flow.

### Things not to do

- **Do not build against the v1.0 endpoints** (`.../oauth2/authorize`, and tokens with no `/v2.0`).
  They still answer, but Microsoft's own reference says "existing applications likely use the Azure
  AD v1.0 endpoint, new applications should use the v2.0 endpoint", and v1.0 tokens differ in their
  claims. Keycloak should point at the `v2.0` URLs in *Endpoints* above and nothing else.
- **Do not use `common`** as the authority: the issuer becomes tenant-specific anyway, and the
  identity provider would accept tokens from any tenant.
- **Do not key on `email`, `preferred_username` or `name`.** All three are mutable and reassignable.

## Mapping to `users`

| `users` column | Source | Note |
| --- | --- | --- |
| `external_id` | `oid` | unique, stable; see below |
| `name` | `name` claim, or edited by an administrator | display only |
| `email` | `email` claim | unique in our table, so a change of address is a data fix, not a login failure |
| `role` | **the database**, not the token | set when the account is created; see *Roles* below |

### Why `oid` and not `sub`

Both are GUIDs and both are immutable for the life of the object, but they scope differently
([ID token claims](https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference)):

- `sub` is **pairwise and per application**: "If a single user signs into two different apps using
  two different client IDs, those apps receive two different values for the subject claim." A new
  app registration is a new client ID, so **every `sub` changes**. If the CMA ever recreates the
  registration — a new tenant migration, a deleted app, a rebuilt environment — every stored `sub`
  is worthless and every user has to be re-linked by hand.
- `oid` is "the immutable identifier for an object… uniquely identifies the user across
  applications"; "two different apps signing in the same user receive the same value in the `oid`
  claim". Microsoft's guidance for storing data per user is "`sub` or `oid` alone… If you need to
  share data across services, `oid` and `tid` is best".

What still changes `oid`: deleting and recreating the user object, and **the tenant**. A person who
exists in two tenants has "a different object ID in each tenant — they're considered different
accounts". So `oid` is stable within one municipality's tenant, which is exactly the scope of one
Elevate instance.

### One mapper is needed, and why

Keycloak does not pass `oid` through by default. Its OIDC broker takes the ID token's `sub` as the
brokered identity id and mints its own `sub` for the Elevate client (the Keycloak user's UUID):

```java
// OIDCIdentityProvider.extractIdentity
String id = idToken.getSubject();
BrokeredIdentityContext identity = new BrokeredIdentityContext(id, getConfig());
...
identity.setId(id);
```

([Keycloak source](https://github.com/keycloak/keycloak/blob/main/services/src/main/java/org/keycloak/broker/oidc/OIDCIdentityProvider.java))

Two consequences:

1. **The token the backend receives has Keycloak's `sub`, which is not `oid`.** To store `oid`, add
   an IdP mapper (*Attribute Importer*: claim `oid` → user attribute `entra_oid`) and a client
   protocol mapper (*User Attribute* → claim `entra_oid`). That is configuration, not code, and
   `get_current_user` then reads `entra_oid`.
2. **Keycloak's own link to the Entra account is on Entra's `sub`.** So recreating the app
   registration breaks the *link* (a user signing in again becomes a new Keycloak user, unless the
   first-login flow links by e-mail, which is a documented security risk) even when the Elevate row
   survives on `oid`. Nothing in our code can prevent that; it is a "re-link everyone" event either
   way, and it is worth writing down.

If the team prefers no extra mappers, store Keycloak's `sub` instead: it works, it needs no mapper,
and it costs the independence from the Keycloak realm described above. Either choice is defensible;
what is not acceptable is storing `email` or the Entra `sub`.

Because `external_id` is one unique column shared with the Autenticação.gov users, prefix the value
(`entra:<oid>`, `gov:<…>`). Two opaque namespaces in one unique index is a collision waiting for a
surprise.

### Roles: the database decides

`require_role` reads `users.role`, a column. The token's `realm_access.roles` is therefore not
needed to authorize a request, and mapping groups to roles in Keycloak is **optional for the first
release**. It is needed only for two things: creating users automatically, and letting a role follow
a person when they change department. Both are worth having eventually; neither is worth blocking
the integration on. Start with an administrator creating the row (as `api.seed` does today), and add
the claim→role mapping when CMA has decided what its groups are called.

## What CMA must do, and what can block us

| Item | Effect on Elevate | What the app admin must check |
| --- | --- | --- |
| Tenant + tenant ID | The issuer, every URL, and the app registration live in it | Does CMA have a tenant for `cm-aveiro.pt`? Which one is authoritative? |
| Admin consent | Without it, users may see a consent prompt or `AADSTS65001` | User consent settings; grant consent for the app |
| Conditional Access (*needs P1*) | Policies are evaluated at step 4, inside Entra. They can block sign-in for a legitimate employee | Is the app in scope of any policy? Test with **What if** before rollout |
| "Require compliant device" / "hybrid joined" | Blocks any machine Intune does not manage — including a demo laptop and personal phones | Exclude the Elevate app from device policies, or accept that staff must use a managed device |
| MFA | Fine: it happens inside the Entra page, and Keycloak's server-to-server call is unaffected | Nothing; just do not put a service account behind the flow |
| Security defaults (*Free tier*) | MFA for everybody, legacy auth and device code flow blocked. Our authorization-code flow is not legacy auth | Whether security defaults or Conditional Access is on — not both |
| Sign-in frequency / persistent session | Users re-enter credentials more often; Keycloak's session may outlive Entra's | Nothing for us; a UX question |
| IP restrictions / named locations | Staff on mobile data or from home may be refused | Which locations are allowed |
| "Assignment required?" on the enterprise app | `AADSTS50105` for anyone not assigned | Assign the groups that may use Elevate |
| Cross-tenant access settings (guests) | Decides whether a contractor's own tenant can be used | §6 |

The reassuring part: **none of these can break the backend**. They decide whether a person can
authenticate at Entra; once Keycloak has issued its token, Elevate does not care how it was
obtained.

### Who the users are: employees and contractors

`UserRole` has five values — `owner`, `maintenance`, `urban_planning`, `municipal_manager`,
`inspection` (`app/backend/api/accounts/models.py`). Three audiences hide behind them:

- **CMA employees**: municipal managers, urban planning, and whoever administers the app. Members of
  CMA's tenant. Nothing special.
- **The maintenance company and the inspection company**: contractors with a contract with the CMA
  (`maintenance_companies`, `inspection_companies`). They are not CMA staff but they are not the
  public either.

A **B2B guest account is the right answer for the contractors**
([what is B2B](https://learn.microsoft.com/en-us/entra/external-id/what-is-b2b)): CMA invites the
person, they sign in with their own company credentials (or a one-time e-mail code), and CMA can
revoke them the day the contract ends. It changes nothing about `oid`: the guest is a user object in
CMA's tenant with its own `oid`, stable for as long as the guest object exists. It does change one
thing that matters: **the guest's `oid` is not the same as their `oid` in their own tenant**, and if
CMA ever deletes and re-invites them, the guest object and its `oid` are new. Treat a re-invited
guest as a new person, as Microsoft advises.

The alternative — a member account managed by CMA — is simpler to license and to police with
Conditional Access, but it means CMA owns a password for an outsider. Prefer the guest.

## Licensing and cost

Nothing in the documentation we found charges for an app registration or for an OIDC sign-in as
such: what the license tier gates is the **policy** around the sign-in
([Entra licensing](https://learn.microsoft.com/en-us/entra/fundamentals/licensing)).

| | Entra ID Free | P1 | P2 |
| --- | --- | --- | --- |
| OIDC/SAML sign-in to a registered app | Yes | Yes | Yes |
| MFA | Yes, through security defaults: Authenticator only; phone call and SMS are not offered in the Free column | Yes, all methods, admin control, fraud alert, trusted IPs | Yes |
| Conditional Access | No | **Yes** | Yes |
| Risk-based Conditional Access (Identity Protection) | No | No | **Yes** |
| Device compliance as a CA control | — | Yes, but Intune is licensed separately | Yes |
| PIM, access reviews | No | No | Yes (PIM); access reviews are P2/Governance |

P1 is included in Microsoft 365 E3 and Business Premium; P2 in Microsoft 365 E5
([licensing](https://learn.microsoft.com/en-us/entra/fundamentals/licensing)). So the practical
question is not "what does Entra cost" but "what does CMA already own": a municipality on Microsoft
365 E3 already has everything Elevate needs, including Conditional Access.

**We did not assume either a tenant or a tier.** Both are questions for CMA (§10). We also did not
quote a price: Microsoft publishes list prices per user per month, but CMA's agreement (EA, CSP, or
an M365 bundle) is what decides the real number.

**If citizens were ever considered for Entra:** that is Entra **External ID**, billed per monthly
active user, and "core features are free for your first 50,000 monthly active users"
([licensing](https://learn.microsoft.com/en-us/entra/fundamentals/licensing),
[External ID pricing](https://learn.microsoft.com/en-us/entra/external-id/external-identities-pricing)).
It is technically possible and strategically wrong here: owners already have an identity the State
issues them (§8).

**Guests are billed per MAU**, free within the same 50,000, so the handful of contractor accounts
cost nothing in practice.

## Effort and comparison with the Autenticação.gov route

| Work | Where | Size |
| --- | --- | --- |
| App registration + secret + consent | CMA tenant (or a dev tenant) | 15 minutes of an administrator's time |
| Keycloak identity provider + 2 mappers + login button | Keycloak admin console | 1–2 hours |
| `get_current_user` validates the OIDC token | `app/backend/api/auth.py` | already planned; ~1 file |
| Login page, token storage, `role` from the server instead of the profile `<select>` | `app/frontend/src/app/` and `shared/auth/` | the largest piece; 1–2 days, and it is the same for either IdP |
| Group/app-role design with CMA | meetings | the unbounded part |

So: **hours of configuration, one to two days of frontend work, and a dependency on CMA**. No
backend feature work, no new table, no migration.

The honest comparison with Autenticação.gov (detail in
[AutenticacaoGov.md](AutenticacaoGov.md)) is about who is on the other side, not about the protocol:

| | Entra ID | Autenticação.gov |
| --- | --- | --- |
| Who enables it | CMA's own administrator, inside CMA's own tenant | an external entity's onboarding process, with credentials and certificates exchanged |
| Protocol | OIDC, which Keycloak brokers natively | a State protocol; the detail belongs to the other document |
| Who the users are | staff, who already have the account | citizens, who are the point of the exercise |
| Our configuration | one identity provider, one button | one identity provider, one button |

Neither needs code in the backend. The difference is calendar time: the Entra app registration can
be created today by anyone with a tenant, while Autenticação.gov waits on a third party. That is an
argument for doing Entra **first**: it proves the brokering, the login page and `get_current_user`
with a real user directory, and it does not depend on the slower onboarding.

## Phased plan

**Phase 0 — demo, no CMA dependency.** A free Entra tenant (Azure free account, or a Microsoft 365
developer sandbox), two test users and a group. Register the app with the redirect URI
`http://localhost:8080/realms/elevate/broker/entra/endpoint`; `http` is accepted for `localhost`
only, which is exactly what the `start-dev` Keycloak in `compose.yml` needs
([redirect URI rules](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url)). Configure
the identity provider, add the `kc_idp_hint=entra` button, and log in as a test employee. This can be
done now and is worth doing before the CMA conversation, because it turns the questions in §10 into
a five-minute demonstration.

**Phase 1 — the planned `get_current_user` change**, against the dev Keycloak, keeping `X-User-Id`
for the tests. This is the separate task that `Keycloak.md` already lists and is independent of
which identity providers are connected.

**Phase 2 — real integration.** CMA's tenant ID, app registration in the production tenant,
certificate instead of secret, HTTPS hostname for Keycloak, admin consent, assignment of the groups
that may use the app, and the Conditional Access review. Nothing in Elevate changes except
configuration.

**Phase 3 — roles follow the directory.** App roles (or groups) in Entra → Keycloak realm roles →
`users.role`, plus guest invitations for the maintenance and inspection companies.

**Phase 4 — the second identity provider.** Autenticação.gov alongside Entra in the same realm, the
login page showing one button per audience, and each side's mapping producing the right `role`.

## Open questions

For CMA:

1. **Is there a Microsoft Entra tenant for the municipality, and what is its tenant ID?** Everything
   in §4 is derived from it.
2. **Which license tier?** Free, P1, or an M365 bundle (E3/E5/Business Premium). This decides whether
   Conditional Access and which MFA methods are available, not whether Elevate can use Entra.
3. **Who can register the app, and who can grant tenant-wide consent?** Usually two people.
4. **Are the maintenance and inspection companies' staff CMA accounts, guests, or something else?**
   Guests are our recommendation (§6); it is CMA's policy decision.
5. **Which Conditional Access policies would cover this app**, and is a compliant device required?
   If yes, staff on personal phones will not get in, and a demo laptop will not either.
6. **Are there existing security groups that already mean "urbanismo", "gestão municipal",
   "manutenção", "inspeção"?** If not, who creates them?
7. **Will Keycloak be reachable over HTTPS from the internet**, or only inside the municipal
   network? The redirect URI has to be `https` and reachable by the employee's browser.
8. **Is there a policy against third-party or non-catalogued applications** (consent workflow, app
   governance) that Elevate would have to go through?
9. **Who removes access when someone leaves**, and is that tied to the Entra account (the reason to
   prefer Entra over local Keycloak accounts)?

For us:

10. App roles or groups (see *The `groups` problem*), and `oid` or Keycloak `sub` (§5) — decide
    before Phase 2, because they decide what `external_id` holds.

## Sources

Microsoft Learn, unless stated. All checked on 10/12/2026.

| URL | What it supported |
| --- | --- |
| https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app | Registering an app, supported account types, Application Developer role, app cannot move tenants |
| https://learn.microsoft.com/en-us/entra/identity-platform/single-and-multi-tenant-apps | Single vs multi-tenant audience, who can sign in |
| https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols | Endpoint shapes, `{tenant}` values, app registration basics |
| https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc | Discovery, authorize, token, JWKS, logout, UserInfo URLs; `openid profile email`; ID tokens must be enabled on the Web platform |
| https://login.microsoftonline.com/common/v2.0/.well-known/openid-configuration | Live metadata: tenant-scoped issuer, `token_endpoint_auth_methods_supported` (`client_secret_post`, `private_key_jwt`, `client_secret_basic`), front-channel logout, `claims_supported` |
| https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference | `oid` vs `sub`, `sub` is pairwise per client ID, `oid` stable across apps and per tenant, `tid`, guest objects differ per tenant, groups overage (200 JWT / 150 SAML), `email`/`name` mutable, `profile` scope needed for `oid` |
| https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims | Adding the `groups` claim per token type, `groupMembershipClaims` values, 200-group limit, groups-as-roles |
| https://learn.microsoft.com/en-us/entra/identity/hybrid/connect/how-to-connect-fed-group-claims | Group claim values are object IDs by default; `sAMAccountName` only for AD-synced groups; cloud-only names only in ApplicationGroup mode; overage; "prefer application roles"; groups-assigned-to-app as the workaround |
| https://learn.microsoft.com/en-us/entra/identity-platform/howto-add-app-roles-in-apps | App roles, assignment to users/groups, `roles` in the ID token, app roles vs groups ("will break in the next tenant") |
| https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials | Client secret lifetime, certificate recommended for production, what federated credentials are for |
| https://learn.microsoft.com/en-us/entra/identity-platform/reply-url | Redirect URI must be `https` except localhost; Web vs SPA platform; exact match and case |
| https://learn.microsoft.com/en-us/entra/identity-platform/userinfo | UserInfo returns only `sub`/`name`/`given_name`/`family_name`/`picture`/`email` and cannot be customized |
| https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent | Who may grant tenant-wide consent; the `/adminconsent` URL |
| https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-user-consent | User consent settings, admin consent required when user consent is disabled |
| https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/assign-user-or-group-access-portal | Assignment required and assigning users/groups to the enterprise app |
| https://learn.microsoft.com/en-us/entra/identity/conditional-access/overview | Conditional Access signals and decisions; requires P1; risk needs P2; Intune licensed separately |
| https://learn.microsoft.com/en-us/entra/identity/conditional-access/concept-conditional-access-policy-common | The templates: require MFA, require compliant device, block by location, report-only first |
| https://learn.microsoft.com/en-us/entra/fundamentals/security-defaults | What security defaults do on the Free tier: MFA for all, legacy auth and device code flow blocked |
| https://learn.microsoft.com/en-us/entra/fundamentals/licensing | Free/P1/P2 feature table for authentication, what each tier includes, P1 in E3, P2 in E5, External ID free to 50,000 MAU |
| https://www.microsoft.com/en-us/security/business/microsoft-entra-pricing | Azure AD renamed Entra ID in 2023; Entra ID Free definition; External ID free tier (page is JS-rendered; used for naming and the FAQ only, not for prices) |
| https://learn.microsoft.com/en-us/entra/external-id/what-is-b2b | B2B guests, invitation and redemption, guest object in the resource tenant, cross-tenant access settings |
| https://learn.microsoft.com/en-us/entra/external-id/external-identities-pricing | MAU billing, guests counted as MAU, premium add-ons |
| https://www.keycloak.org/docs/latest/server_admin/#_identity_broker_oidc | Keycloak 26.8.2: OpenID Connect v1.0 provider fields (authorization, token, logout, UserInfo, issuer, default scopes, client authentication, Validate Signatures, JWKS, backchannel logout) |
| https://www.keycloak.org/docs/latest/server_admin/#_general-idp-config | Alias builds the redirect URI; Hide on Login Page; Trust Email; First Login Flow; Sync Mode; verify essential claim |
| https://www.keycloak.org/docs/latest/server_admin/#_client_suggested_idp | `kc_idp_hint` |
| https://www.keycloak.org/docs/latest/server_admin/#_mappers | Identity provider mappers, claim to user attribute, sync modes |
| https://www.keycloak.org/docs/latest/server_admin/#_microsoft | Keycloak's built-in Microsoft social provider (present, but not what we use) |
| https://github.com/keycloak/keycloak/blob/main/services/src/main/java/org/keycloak/broker/oidc/OIDCIdentityProvider.java | Source: the brokered id is the ID token's `sub`, replaced by the UserInfo `sub` when a User Info URL is configured |
| https://github.com/keycloak/keycloak/tree/main/services/src/main/java/org/keycloak/broker/oidc/mappers | Source: available OIDC broker mappers (`AdvancedClaimToRoleMapper`, `UserAttributeMapper`, …) |

Not cited: the Microsoft Entra pricing page's feature table and per-user prices, which are rendered
by script and were not readable; the tier table above comes from the Learn licensing page instead.
