-- Three demo listings pointed at retailer images that no longer load in a
-- browser (removed or hotlink-blocked). Replace them with free photos from
-- Unsplash (Unsplash License). Only rows still using the original URLs are
-- changed, so images a user has since replaced are left alone.
--   30 Nordik Viking Heated Ski Goggles: unsplash.com/photos/nFs98G05ZHM
--   31 S&M Wool Scarf:                   unsplash.com/photos/CNjfgzoY8JU
--   37 Cartier Bracelet:                 unsplash.com/photos/kO7Wlx8XFmM

UPDATE Post_Image
SET image_url = 'https://images.unsplash.com/photo-1614358606268-aa86853578b4?auto=format&fit=crop&w=1200&q=80'
WHERE post_id = 30
  AND image_url = 'https://cdn11.bigcommerce.com/s-6ravsmq/images/stencil/1500x1500/products/2349/13232/0A4A0141_OK__08077.1679084732.jpg?c=2';

UPDATE Post_Image
SET image_url = 'https://images.unsplash.com/photo-1457545195570-67f207084966?auto=format&fit=crop&w=1200&q=80'
WHERE post_id = 31
  AND image_url = 'https://www.spierandmackay.com/files/catalog/PRODUCT_IMAGES/Spier&Mackay-JSBH2110-3-Taupe%20-%20Wool%20Scarf%20(3).jpg';

UPDATE Post_Image
SET image_url = 'https://images.unsplash.com/photo-1740567177735-b3a751eb3891?auto=format&fit=crop&w=1200&q=80'
WHERE post_id = 37
  AND image_url = 'https://int.cartier.com/content/dam/rcq/car/U7/eS/1R/TK/S6/ar/Sj/gq/ZT/gu/vg/U7eS1RTKS6arSjgqZTguvg.png.scale.600.high.love-bracelet-classic-model-rose-gold.png';
