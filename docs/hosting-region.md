# Hosting region (InstaCloud)

**API: InstaCloud region `us-east` = "US East (Virginia)", USA.** Checked 2026-10-30.

Sources:
1. DNS: `api.doctoresrd.com` is a CNAME to `prod-use1.instacloud-dns.com` (`use1` = us-east-1),
   via `https://cloudflare-dns.com/dns-query?name=api.doctoresrd.com&type=CNAME`.
2. InstaCloud's public region list `https://api.instacloud.com/regions`: `us-east` ->
   "US East (Virginia)"; the only other regions are Frankfurt and Singapore.
3. IP geolocation is NOT usable as proof: the host resolves to Cloudflare anycast IPs
   (104.18.2.81 / 104.18.3.81, `server: cloudflare`, `cf-ray ...-IAD` = edge PoP Ashburn VA,
   which is consistent but only shows the edge).

Postgres: same InstaCloud project; not independently confirmed (needs `insta postgres
stats` / console, which needs a logged-in CLI). Confirm in the console (service -> region) and
update this file. Web app: Vercel (global CDN; functions region per Vercel project settings).
Data residency: patient data is stored outside the Dominican Republic (USA).
