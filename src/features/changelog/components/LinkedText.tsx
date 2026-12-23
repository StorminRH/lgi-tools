import { ExternalLink, inlineLink } from '@/components/ui/text-link';
import { splitLinks } from '../links';

export function LinkedText({ children }: { children: string }) {
  return splitLinks(children).map(({ text, href }, i) =>
    href ? <ExternalLink key={i} href={href} className={inlineLink}>{text}</ExternalLink> : text,
  );
}
