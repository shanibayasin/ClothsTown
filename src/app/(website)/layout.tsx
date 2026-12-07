import Navbar from "@/components/layout/Navbar";
import Footer from "@/components/layout/Footer";
import AnnouncementBar from "@/components/layout/AnnouncementBar";
import ScrollToTop from "@/components/layout/ScrollToTop";
import { CartProvider } from "@/context/CartContext";
import { WishlistProvider } from "@/context/WishlistContext";

export default function WebsiteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const currentYear = new Date().getFullYear();

  return (
    <CartProvider>
      <WishlistProvider>
        <ScrollToTop />
        <AnnouncementBar />
        <Navbar currentYear={currentYear} />

        {children}

        <Footer currentYear={currentYear} />
      </WishlistProvider>
    </CartProvider>
  );
}