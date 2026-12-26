import { Topbar } from '@/components/topbar'
import { SiteFooter } from '@/components/site-footer'

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Topbar />
      <main id="main">{children}</main>
      <SiteFooter />
    </>
  )
}
