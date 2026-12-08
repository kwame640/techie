import { useEffect, useRef, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  ShoppingCart, Star, Store, Truck, Check,
  Plus, Minus, Heart, ChevronLeft, ChevronRight,
  Search, ShieldCheck, RotateCcw,
} from 'lucide-react';
import { sampleProducts } from '../../data/marketplaceData';
import type { ProductVariationOption } from '../../types/marketplace';
import { products as shopCatalog } from '../../data/products';
import logoImage from '../../images/nkay.png';
import { useShop } from '../../context/ShopContext';
import type { Product as ShopProduct } from '../../types';
import type { Business as MarketplaceBusiness, Product as MarketplaceProduct } from '../../types/marketplace';

const optionLabel = (option: string | ProductVariationOption) =>
  typeof option === 'string' ? option : option.label;

const optionDelta = (option: string | ProductVariationOption) =>
  typeof option === 'object' && option ? Number(option.priceDelta) || 0 : 0;

const COLOR_HEX: Record<string, string> = {
  black: '#1c1917', white: '#ffffff', red: '#dc2626', blue: '#2563eb',
  green: '#16a34a', pink: '#ec4899', grey: '#6b7280', gray: '#6b7280',
  beige: '#d6c3a5', khaki: '#c3b091', navy: '#1e3a8a', burgundy: '#7f1d3d',
  gold: '#d4af37', 'champagne gold': '#e8d3a2', silver: '#c0c0c0', clear: '#e5e7eb', brown: '#92400e',
  orange: '#ea580c', purple: '#9333ea', yellow: '#eab308', multicolor: '#a855f7',
};

const colorHex = (name: string) => COLOR_HEX[name.trim().toLowerCase()] || '#d6d3d1';

const isColorGroup = (name: string) => /colou?r/i.test(name);
const isSizeGroup = (name: string) => /^size$/i.test(name.trim());

export const ProductPage = () => {
  const { productId } = useParams<{ productId: string }>();
  const navigate = useNavigate();
  const { addToCart, addToWishlist, isInWishlist, cartCount } = useShop();
  const [quantity, setQuantity] = useState(1);
  const [activeImage, setActiveImage] = useState(0);
  const [justAdded, setJustAdded] = useState(false);
  const [pickedOptions, setPickedOptions] = useState<Record<string, string>>({});
  const [headerSearch, setHeaderSearch] = useState('');
  const addedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (addedTimerRef.current) window.clearTimeout(addedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setActiveImage(0);
    setQuantity(1);
    setPickedOptions({});
  }, [productId]);

  const marketProduct = sampleProducts.find(p => p.id === productId);
  const shopListing = marketProduct ? undefined : shopCatalog.find(p => p.id === productId);

  const product: MarketplaceProduct | undefined =
    marketProduct ||
    (shopListing
      ? {
          id: shopListing.id,
          businessId: 'nkay-shop',
          name: shopListing.name,
          description: shopListing.description,
          category: shopListing.category as MarketplaceProduct['category'],
          price: shopListing.originalPrice || shopListing.price,
          discountPrice: shopListing.originalPrice ? shopListing.price : undefined,
          images: [shopListing.image, ...(shopListing.images || []).slice(1)],
          stock: shopListing.inStock ? 50 : 0,
          status: shopListing.inStock ? ('active' as const) : ('out_of_stock' as const),
          rating: shopListing.rating,
          reviewCount: shopListing.reviews,
          salesCount: 0,
          specs: shopListing.specs,
          createdAt: new Date(),
          updatedAt: new Date(),
        }
      : undefined);

  const business: MarketplaceBusiness | undefined = product
    ? {
          id: 'nkay-shop',
          ownerId: 'nkay-shop',
          name: 'NKAY Shop',
          description: "NKAY's own curated collection of quality products delivered across Ghana.",
          category: 'Other',
          region: 'Greater Accra',
          city: 'Accra',
          area: 'Accra',
          pickupLocation: 'Accra, Ghana',
          phone: '0552951226',
          email: 'support@nkay.com',
          openingHours: {},
          verificationStatus: 'approved',
          storeUrl: '',
          rating: 4.8,
          reviewCount: shopCatalog.length,
          followerCount: 0,
          productCount: shopCatalog.length,
          orderCount: 0,
          status: 'live',
          deliveryOptions: ['nkay_delivery'],
          paymentMethods: [],
          createdAt: new Date(),
        }
    : undefined;

  // Color choices require an explicit customer selection; other groups keep
  // their first-option default for compatibility with existing listings.
  const variations = product?.variations || [];
  const selection: Record<string, string> = {};
  for (const variation of variations) {
    const picked = pickedOptions[variation.name];
    selection[variation.name] =
      picked && variation.options.some((o) => optionLabel(o) === picked)
        ? picked
        : isColorGroup(variation.name)
          ? ''
          : optionLabel(variation.options[0]);
  }
  const hasVariations = variations.length > 0;
  const selectedOptions: Record<string, string> = {};
  for (const [group, option] of Object.entries(selection)) {
    if (option) selectedOptions[group] = option;
  }

  const variantDelta = variations.reduce((sum, variation) => {
    const chosen = variation.options.find((o) => optionLabel(o) === selection[variation.name]);
    return sum + (chosen ? optionDelta(chosen) : 0);
  }, 0);

  if (!product || !business) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <Store className="w-16 h-16 text-gray-300 mx-auto mb-4" />
          <p className="text-text-light">Product not found</p>
        </div>
      </div>
    );
  }

  const hasDiscount = Boolean(product.discountPrice && product.discountPrice < product.price);
  const price = (hasDiscount && product.discountPrice ? product.discountPrice : product.price) + variantDelta;
  const compareAtPrice = hasDiscount ? product.price + variantDelta : undefined;

  const colorGroup = variations.find((v) => isColorGroup(v.name));
  const sizeGroup = variations.find((v) => isSizeGroup(v.name));
  const selectedColor = colorGroup ? selection[colorGroup.name] || undefined : undefined;
  const selectedSize = sizeGroup ? selection[sizeGroup.name] || undefined : undefined;
  const selectedColorOption = colorGroup?.options.find((option) => optionLabel(option) === selectedColor);
  const selectedColorImage =
    typeof selectedColorOption === 'object' && selectedColorOption
      ? selectedColorOption.image
      : undefined;
  const canPurchase = product.stock > 0 && (!colorGroup || Boolean(selectedColor));

  const shopProduct: ShopProduct = {
    id: product.id,
    name: product.name,
    description: product.description,
    price,
    originalPrice: compareAtPrice,
    image: product.images?.[0] || '/products/placeholder.svg',
    images: product.images || [],
    category: product.category,
    rating: product.rating,
    reviews: product.reviewCount,
    colors: colorGroup ? colorGroup.options.map(optionLabel) : [],
    sizes: sizeGroup ? sizeGroup.options.map(optionLabel) : [],
    inStock: product.stock > 0,
    discount: compareAtPrice
      ? Math.round(((compareAtPrice - price) / compareAtPrice) * 100)
      : undefined,
  };

  const discount = compareAtPrice
    ? Math.round(((compareAtPrice - price) / compareAtPrice) * 100)
    : 0;
  const isNewProduct =
    product.createdAt.getTime() > Date.now() - 30 * 24 * 60 * 60 * 1000;
  const availableQty = product.stock > 0 ? product.stock : 0;

  const handleAddToCart = () => {
    if (!canPurchase) return;
    addToCart(
      selectedColorImage ? { ...shopProduct, image: selectedColorImage } : shopProduct,
      quantity,
      selectedColor,
      selectedSize,
      Object.keys(selectedOptions).length ? selectedOptions : undefined
    );
    setJustAdded(true);
    if (addedTimerRef.current) window.clearTimeout(addedTimerRef.current);
    addedTimerRef.current = window.setTimeout(() => setJustAdded(false), 1600);
  };

  const handleBuyNow = () => {
    if (!canPurchase) return;
    // Buy Now skips the cart and prices this exact product + quantity at checkout.
    const variantParam = Object.keys(selectedOptions).length
      ? `&variant=${encodeURIComponent(JSON.stringify(selectedOptions))}`
      : '';
    navigate(`/customer/checkout?productId=${encodeURIComponent(product.id)}&qty=${quantity}${variantParam}`);
  };

  const handleWishlist = () => {
    if (isInWishlist(product.id)) return;
    addToWishlist(shopProduct);
  };

  const handleQuantityChange = (delta: number) => {
    const newVal = quantity + delta;
    if (newVal < 1) return;
    if (newVal > availableQty) return;
    setQuantity(newVal);
  };

  const images = product.images && product.images.length > 0 ? product.images : ['/products/placeholder.svg'];
  const relatedProducts = sampleProducts
    .filter((item) => item.id !== product.id && item.category === product.category)
    .slice(0, 4);

  return (
    <div className="min-h-screen bg-[#fbfaf8] text-text">
      <header className="sticky top-0 z-50 bg-white/95 backdrop-blur-md border-b border-[#eee7e1]">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 h-16 lg:h-20 flex items-center gap-3 lg:gap-6">
          <Link to="/" className="flex items-center gap-2 flex-shrink-0">
            <img src={logoImage} alt="NKAY" className="h-9 lg:h-10 w-auto" />
            <span className="hidden sm:inline text-xl lg:text-2xl font-bold text-primary">NKAY</span>
          </Link>

          <form
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              const query = headerSearch.trim();
              if (query) navigate(`/search?q=${encodeURIComponent(query)}`);
            }}
            className="relative flex-1 max-w-2xl mx-auto"
          >
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#9a887d]" />
            <input
              value={headerSearch}
              onChange={(event) => setHeaderSearch(event.target.value)}
              placeholder="Search products"
              className="w-full h-10 lg:h-11 rounded-xl border border-[#e7ddd7] bg-[#faf8f6] pl-10 pr-4 text-sm outline-none transition focus:border-primary/50 focus:bg-white focus:ring-4 focus:ring-primary/5"
            />
          </form>

          <Link
            to="/customer/cart"
            aria-label={`Cart with ${cartCount} items`}
            className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-[#eee7e1] text-primary transition hover:bg-accent-beige"
          >
            <ShoppingCart className="w-5 h-5" />
            {cartCount > 0 && (
              <span className="absolute -right-1.5 -top-1.5 min-w-[20px] h-5 px-1 rounded-full bg-[#c24132] text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white">
                {cartCount > 99 ? '99+' : cartCount}
              </span>
            )}
          </Link>
        </div>
      </header>

      <main className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-8">
        <nav aria-label="Breadcrumb" className="mb-5 flex items-center gap-2 text-xs sm:text-sm text-[#89786d]">
          <Link to="/" className="hover:text-primary">Home</Link>
          <span>/</span>
          <Link
            to="/search"
            className="hover:text-primary"
          >
            {product.category}
          </Link>
          <span>/</span>
          <span className="min-w-0 truncate text-[#4e4037]">{product.name}</span>
        </nav>

        <div className="grid lg:grid-cols-[minmax(0,1.18fr)_minmax(360px,0.82fr)] gap-7 xl:gap-10 items-start">
          {/* Gallery */}
          <section className="lg:sticky lg:top-28 grid sm:grid-cols-[72px_minmax(0,1fr)] gap-3">
            {images.length > 1 && (
              <div className="order-2 sm:order-1 flex sm:flex-col gap-2 overflow-x-auto sm:overflow-visible scrollbar-hide">
                {images.map((img, idx) => (
                  <button
                    key={`${img}-${idx}`}
                    type="button"
                    onClick={() => setActiveImage(idx)}
                    aria-label={`View image ${idx + 1}`}
                    className={`relative flex-shrink-0 w-16 h-16 sm:w-[72px] sm:h-[72px] rounded-xl overflow-hidden border-2 bg-[#f4eee8] transition ${
                      activeImage === idx
                        ? 'border-primary shadow-[0_0_0_3px_rgba(90,56,37,0.08)]'
                        : 'border-transparent opacity-70 hover:opacity-100'
                    }`}
                  >
                    <img src={img} alt="" className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            )}

            <div className={`order-1 sm:order-2 ${images.length === 1 ? 'sm:col-start-2' : ''}`}>
              <div className="relative aspect-[4/3] sm:aspect-square rounded-[24px] bg-[#f2ede7] overflow-hidden ring-1 ring-black/[0.04]">
                {images[activeImage] ? (
                  <img
                    src={images[activeImage]}
                    alt={product.name}
                    className="w-full h-full object-contain sm:object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center">
                    <Store className="w-24 h-24 text-primary/30" />
                  </div>
                )}

                {isNewProduct ? (
                  <span className="absolute left-4 top-4 rounded-full bg-primary px-3 py-1.5 text-xs font-bold text-white shadow-sm">
                    New
                  </span>
                ) : discount > 0 ? (
                  <span className="absolute left-4 top-4 rounded-full bg-[#c24132] px-3 py-1.5 text-xs font-bold text-white shadow-sm">
                    Save {discount}%
                  </span>
                ) : null}

                {images.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setActiveImage(Math.max(0, activeImage - 1))}
                      disabled={activeImage === 0}
                      aria-label="Previous image"
                      className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/95 shadow-md flex items-center justify-center text-primary disabled:opacity-35"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveImage(Math.min(images.length - 1, activeImage + 1))}
                      disabled={activeImage === images.length - 1}
                      aria-label="Next image"
                      className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/95 shadow-md flex items-center justify-center text-primary disabled:opacity-35"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          </section>

          {/* Purchase panel */}
          <section className="min-w-0">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
                {product.category}
              </span>
              <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full ${
                product.status === 'active'
                  ? 'bg-[#edf7f1] text-[#24754f]'
                  : 'bg-gray-100 text-gray-500'
              }`}>
                <span className={`w-1.5 h-1.5 rounded-full ${product.status === 'active' ? 'bg-[#31a66a]' : 'bg-gray-400'}`} />
                {product.status === 'active' ? 'In stock' : 'Out of stock'}
              </span>
            </div>

            <h1 className="text-[28px] sm:text-[36px] leading-tight font-bold tracking-tight text-[#251a14] mb-3">
              {product.name}
            </h1>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-5 text-sm">
              <div className="flex items-center gap-1.5">
                <div className="flex items-center">
                  {[0, 1, 2, 3, 4].map((star) => (
                    <Star
                      key={star}
                      className={`w-4 h-4 ${star < Math.round(product.rating) ? 'fill-[#e8a11a] text-[#e8a11a]' : 'text-[#d8d0ca]'}`}
                    />
                  ))}
                </div>
                <span className="font-semibold">{product.rating}</span>
                <span className="text-[#89786d]">({product.reviewCount})</span>
              </div>
              <span className="hidden sm:block w-px h-4 bg-[#ddd3cc]" />
              <span className="text-[#89786d]">{product.salesCount} sold</span>
            </div>

            <div className="mb-5 rounded-2xl border border-[#eee5df] bg-white px-4 py-3.5">
              <div className="flex items-end flex-wrap gap-3">
                <span className="text-[32px] leading-none font-bold tracking-tight text-primary">GH₵{price.toLocaleString()}</span>
                {compareAtPrice && compareAtPrice > price && (
                  <>
                    <span className="pb-0.5 text-lg text-[#aaa098] line-through">GH₵{compareAtPrice.toLocaleString()}</span>
                    {isNewProduct ? (
                      <span className="mb-0.5 text-xs bg-primary text-white px-2.5 py-1 rounded-full font-bold">
                        New
                      </span>
                    ) : (
                      <span className="mb-0.5 text-xs bg-[#fbeee9] text-[#b34d3d] px-2.5 py-1 rounded-full font-bold">
                        -{discount}%
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>

            {product.description && (
              <p className="text-[15px] text-[#716158] mb-5 leading-7">{product.description}</p>
            )}

            {/* Variant picker — colour swatches and size/option pills with
                per-option price adjustments */}
            {hasVariations && (
              <div className="mb-6 space-y-4">
                {variations.map((variation) => {
                  const colorish = isColorGroup(variation.name);
                  return (
                    <div key={variation.name}>
                      <div className="flex items-baseline justify-between mb-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-text-light">
                          {variation.name}
                        </p>
                        <p className="text-xs font-medium text-primary">
                          {selection[variation.name] || (colorish ? 'Choose a color' : 'Choose an option')}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {variation.options.map((option) => {
                          const label = optionLabel(option);
                          const delta = optionDelta(option);
                          const active = selection[variation.name] === label;
                          return (
                            <button
                              key={label}
                              type="button"
                              onClick={() => {
                                setPickedOptions((current) => ({
                                  ...current,
                                  [variation.name]: label,
                                }));
                                const optionImage =
                                  typeof option === 'object' && option ? option.image : undefined;
                                const imageIndex = optionImage ? images.indexOf(optionImage) : -1;
                                if (imageIndex >= 0) setActiveImage(imageIndex);
                              }}
                              aria-pressed={active}
                              className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition ${
                                active
                                  ? 'border-primary bg-primary/5 text-primary ring-1 ring-primary/30'
                                  : 'border-[#e7ddd7] bg-white text-[#4e362a] hover:border-primary/50'
                              }`}
                            >
                              {colorish && (
                                <span
                                  className="h-4 w-4 rounded-full border border-black/10 flex-shrink-0"
                                  style={{ backgroundColor: colorHex(label) }}
                                />
                              )}
                              <span>{label}</span>
                              {delta > 0 && (
                                <span className={`text-[11px] font-semibold ${active ? 'text-primary' : 'text-[#9a887d]'}`}>
                                  +GH₵{delta.toLocaleString()}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
                {variantDelta > 0 && (
                  <p className="text-xs text-[#806e64]">
                    Selected options add <span className="font-semibold text-primary">GH₵{variantDelta.toLocaleString()}</span> to this item.
                  </p>
                )}
                {colorGroup && !selectedColor && (
                  <p className="text-sm font-medium text-[#9a4f24]" role="status">
                    Choose a color before continuing.
                  </p>
                )}
              </div>
            )}

            {/* Quantity Selector */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5 rounded-2xl border border-[#eee5df] bg-white p-3">
              <span className="text-sm font-semibold text-text pl-1">Quantity</span>
              <div className="flex items-center rounded-xl border border-[#e7ddd7] overflow-hidden bg-[#fbfaf8]">
                <button
                  onClick={() => handleQuantityChange(-1)}
                  disabled={quantity <= 1}
                  aria-label="Decrease quantity"
                  className="w-10 h-10 flex items-center justify-center text-[#806e64] hover:bg-accent-beige transition disabled:opacity-35"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-11 text-center font-bold text-base">{quantity}</span>
                <button
                  onClick={() => handleQuantityChange(1)}
                  disabled={quantity >= availableQty}
                  aria-label="Increase quantity"
                  className="w-10 h-10 flex items-center justify-center text-[#806e64] hover:bg-accent-beige transition disabled:opacity-35"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
              <span className="text-xs text-[#89786d] pr-1">{availableQty} available</span>
            </div>

            {/* Action Buttons */}
            <div className="grid sm:grid-cols-[1fr_1.12fr] gap-3 mb-3">
              <button
                onClick={handleBuyNow}
                disabled={!canPurchase}
                className="h-14 flex items-center justify-center gap-2 bg-primary text-white rounded-2xl text-base font-bold shadow-[0_10px_24px_rgba(90,56,37,0.16)] hover:bg-[#4d3020] active:scale-[0.99] transition disabled:opacity-60 disabled:cursor-not-allowed"
              >
                Buy Now
              </button>
              <button
                onClick={handleAddToCart}
                disabled={!canPurchase}
                className={`h-14 rounded-2xl text-base font-bold transition flex items-center justify-center gap-2 border ${
                  product.stock === 0
                    ? 'border-gray-200 text-gray-400 cursor-not-allowed'
                    : 'border-[#d8c8bc] bg-white text-primary hover:border-primary hover:bg-[#fbf7f3]'
                } ${justAdded ? 'animate-added-pop' : ''}`}
              >
                {justAdded ? (
                  <>
                    <Check className="w-5 h-5 animate-check-pop" />
                    Added to cart
                  </>
                ) : (
                  <>
                    <ShoppingCart className="w-5 h-5" />
                    Add to Cart
                  </>
                )}
              </button>
            </div>
            <span className="sr-only" role="status" aria-live="polite">
              {justAdded ? `${product.name} added to cart` : ''}
            </span>

            <button
              onClick={handleWishlist}
              className={`w-full h-11 mb-5 flex items-center justify-center gap-2 rounded-xl text-sm font-semibold transition ${
                isInWishlist(product.id)
                  ? 'bg-[#fff0f0] text-[#bd4a50]'
                  : 'border border-[#eee5df] text-[#806e64] hover:border-primary/30 hover:text-primary'
              }`}
            >
              <Heart className={`w-4 h-4 ${isInWishlist(product.id) ? 'fill-[#bd4a50]' : ''}`} />
              {isInWishlist(product.id) ? 'Saved to wishlist' : 'Save to wishlist'}
            </button>

            {/* Delivery Info */}
            <div className="grid grid-cols-3 gap-2 mb-5">
              <div className="rounded-xl border border-[#eee5df] bg-white p-3 text-center">
                <Truck className="w-5 h-5 mx-auto mb-1.5 text-primary" />
                <p className="text-[11px] font-semibold text-[#4e4037]">Fast delivery</p>
              </div>
              <div className="rounded-xl border border-[#eee5df] bg-white p-3 text-center">
                <ShieldCheck className="w-5 h-5 mx-auto mb-1.5 text-primary" />
                <p className="text-[11px] font-semibold text-[#4e4037]">Secure payment</p>
              </div>
              <div className="rounded-xl border border-[#eee5df] bg-white p-3 text-center">
                <RotateCcw className="w-5 h-5 mx-auto mb-1.5 text-primary" />
                <p className="text-[11px] font-semibold text-[#4e4037]">Easy support</p>
              </div>
            </div>

            {/* Specifications */}
            <div className="rounded-2xl border border-[#eee5df] bg-white p-4 sm:p-5">
              <h2 className="text-base font-bold text-[#251a14] mb-4">Product details</h2>
              <div className="grid grid-cols-2 gap-x-5 gap-y-4">
                <div className="border-b border-[#f1ebe7] pb-3">
                  <p className="text-[11px] uppercase tracking-wide text-[#9a887d]">Category</p>
                  <p className="mt-1 font-semibold text-[#4e4037] text-sm">{product.category}</p>
                </div>
                <div className="border-b border-[#f1ebe7] pb-3">
                  <p className="text-[11px] uppercase tracking-wide text-[#9a887d]">SKU</p>
                  <p className="mt-1 font-semibold text-[#4e4037] text-sm">{product.sku || 'N/A'}</p>
                </div>
                <div>
                  <p className="text-[11px] uppercase tracking-wide text-[#9a887d]">Weight</p>
                  <p className="mt-1 font-semibold text-[#4e4037] text-sm">{product.weight ? `${product.weight} kg` : 'N/A'}</p>
                </div>
                <div>
                  <p className="text-[11px] uppercase tracking-wide text-[#9a887d]">Stock</p>
                  <p className="mt-1 font-semibold text-[#4e4037] text-sm">{product.stock} units</p>
                </div>
              </div>
              {product.specs && product.specs.length > 0 && (
                <div className="mt-4 pt-4 border-t border-[#f1ebe7]">
                  <p className="text-[11px] uppercase tracking-wide text-[#9a887d] mb-3">Specifications</p>
                  <dl className="divide-y divide-[#f4eee8]">
                    {product.specs.map((spec) => (
                      <div key={spec.label} className="flex items-baseline justify-between gap-4 py-2">
                        <dt className="text-xs text-[#9a887d] flex-shrink-0">{spec.label}</dt>
                        <dd className="text-xs sm:text-sm font-medium text-[#4e4037] text-right">{spec.value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}
            </div>

          </section>
        </div>

        {relatedProducts.length > 0 && (
          <section className="mt-12 pt-8 border-t border-[#eee5df]">
            <div className="flex items-end justify-between mb-5">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#a18d7f]">More to explore</p>
                <h2 className="mt-1 text-2xl font-bold text-[#251a14]">You may also like</h2>
              </div>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
              {relatedProducts.map((item) => (
                <Link
                  key={item.id}
                  to={`/product/${item.id}`}
                  className="group rounded-2xl border border-[#eee5df] bg-white overflow-hidden transition hover:-translate-y-1 hover:shadow-soft"
                >
                  <div className="aspect-[4/3] bg-[#f3eee8] overflow-hidden">
                    <img
                      src={item.images?.[0] || '/products/placeholder.svg'}
                      alt={item.name}
                      className="w-full h-full object-cover transition duration-500 group-hover:scale-[1.04]"
                    />
                  </div>
                  <div className="p-3 sm:p-4">
                    <h3 className="text-sm font-semibold text-[#382920] line-clamp-2 min-h-[40px]">{item.name}</h3>
                    <p className="mt-2 text-base font-bold text-primary">
                      GH₵{(item.discountPrice && item.discountPrice < item.price ? item.discountPrice : item.price).toLocaleString()}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
};
