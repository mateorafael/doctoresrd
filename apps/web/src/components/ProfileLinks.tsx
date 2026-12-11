/**
 * Doctor's social and web links.
 */
import { useI18n } from "../i18n/context";
import { profileLinkHref } from "../utils/profileUrls";

type Props = {
  websiteUrl?: string | null;
  publicationsUrl?: string | null;
  instagramUrl?: string | null;
};

/**
 * Public profile links (sitio web, publicaciones, Instagram). Hrefs are
 * normalized on render too, so legacy values ("miclinica.com", "@usuario")
 * still open the right page; each opens in a new tab.
 */
export function ProfileLinks({ websiteUrl, publicationsUrl, instagramUrl }: Props) {
  const { t } = useI18n();
  const links = [
    { key: "website", href: profileLinkHref(websiteUrl), label: t("labelWebsite") },
    { key: "publications", href: profileLinkHref(publicationsUrl), label: t("labelPublications") },
    { key: "instagram", href: profileLinkHref(instagramUrl, "instagram"), label: t("labelInstagram") },
  ].filter((l): l is { key: string; href: string; label: string } => !!l.href);
  if (!links.length) return null;
  return (
    <ul className="profile-links li-links">
      {links.map((l) => (
        <li key={l.key}>
          <a href={l.href} target="_blank" rel="noopener noreferrer">
            {l.label}
          </a>
        </li>
      ))}
    </ul>
  );
}
