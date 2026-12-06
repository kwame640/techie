import { useEffect, useRef, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  ShoppingCart, Star, Store, Truck, MapPin, Check,
  Plus, Minus, Heart, ChevronLeft, ChevronRight, ArrowLeft,
} from 'lucide-react';
import { sampleProducts, sampleBusinesses } from '../../data/marketplaceData';
import type { ProductVariationOption } from '../../types/marketplace';
import { products as shopCatalog } from '../../data/products';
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
  gold: '#d4af37', silver: '#c0c0c0', clear: '#e5e7eb', brown: '#92400e',
  orange: '#ea580c', purple: '#9333ea', yellow: '#eab308', multicolor: '#a855f7',
};

const colorHex = (name: string) => COLOR_HEX[name.trim().toLowerCase()] || '#d6d3d1';

const isColorGroup = (name: string) => /colou?r/i.test(name);
const isSizeGroup = (name: string) => /^size$/i.test(name.trim());

export const ProductPage = () => {
  const { productId } = useParams<{ productId: string }>();
  const navigate = useNavigate();
  const { addToCart, addToWishlist, isInWishlist } = useShop();
  const [quantity, setQuantity] = useState(1);
  const [activeImage, setActiveImage] = useState(0);
  const [justAdded, setJustAdded] = useState(false);
  const [pickedOptions, setPickedOptions] = useState<Record<string, string>>({});
  const addedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (addedTimerRef.current) window.clearTimeout(addedTimerRef.current);
    };
  }, []);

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
          createdAt: new Date(),
          updatedAt: new Date(),
        }
      : undefined);

  const business: MarketplaceBusiness | undefined = product
    ? product.businessId === 'nkay-shop'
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
      : sampleBusinesses.find(b => b.id === product.businessId)
    : undefined;

  // Variation selection: defaults to the first option of each group; the
  // customer's picks override them. Selection is "Group Name -> option label".
  const variations = product?.variations || [];
  const selection: Record<string, string> = {};
  for (const variation of variations) {
    const picked = pickedOptions[variation.name];
    selection[variation.name] =
      picked && variation.options.some((o) => optionLabel(o) === picked)
        ? picked
        : optionLabel(variation.options[0]);
  }
  const hasVariations = variations.length > 0;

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
  const selectedColor = colorGroup ? selection[colorGroup.name] : undefined;
  const selectedSize = sizeGroup ? selection[sizeGroup.name] : undefined;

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
  const availableQty = product.stock > 0 ? product.stock : 0;

  const handleAddToCart = () => {
    addToCart(
      shopProduct,
      quantity,
      selectedColor,
      selectedSize,
      hasVariations ? selection : undefined
    );
    setJustAdded(true);
    if (addedTimerRef.current) window.clearTimeout(addedTimerRef.current);
    addedTimerRef.current = window.setTimeout(() => setJustAdded(false), 1600);
  };

  const handleBuyNow = () => {
    // Buy Now skips the cart and prices this exact product + quantity at checkout.
    const variantParam = hasVariations
      ? `&variant=${encodeURIComponent(JSON.stringify(selection))}`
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

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* Back Link */}
        <Link
          to={business.id === 'nkay-shop' ? '/' : `/store/${business.id}`}
          className="inline-flex items-center gap-2 text-text-light hover:text-primary transition-colors mb-6 text-sm"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to {business.name}
        </Link>

        <div className="grid lg:grid-cols-2 gap-8 lg:gap-12">
          {/* Product Images */}
          <div className="space-y-4">
            <div className="relative">
              <div className="aspect-square rounded-2xl bg-gradient-to-br from-accent-beige to-accent-tan overflow-hidden flex items-center justify-center">
                {product.images && product.images[activeImage] ? (
                  <img
                    src={product.images[activeImage]}
                    alt={product.name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Store className="w-24 h-24 text-primary/50" />
                )}
              </div>

              {product.images && product.images.length > 1 && (
                <>
                  <button
                    onClick={() => setActiveImage(Math.max(0, activeImage - 1))}
                    disabled={activeImage === 0}
                    className="absolute left-2 top-1/2 transform -translate-y-1/2 w-10 h-10 bg-white rounded-full shadow-md flex items-center justify-center text-text-light hover:text-primary disabled:opacity-40"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    onClick={() => setActiveImage(Math.min(images.length - 1, activeImage + 1))}
                    disabled={activeImage === images.length - 1}
                    className="absolute right-2 top-1/2 transform -translate-y-1/2 w-10 h-10 bg-white rounded-full shadow-md flex items-center justify-center text-text-light hover:text-primary disabled:opacity-40"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}
            </div>

            {product.images && product.images.length > 1 && (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {product.images.map((img, idx) => (
                  <button
                    key={idx}
                    onClick={() => setActiveImage(idx)}
                    className={`flex-shrink-0 w-20 h-20 rounded-lg overflow-hidden border-2 transition-all ${
                      activeImage === idx ? 'border-primary' : 'border-gray-200'
                    }`}
                  >
                    <img
                      src={img}
                      alt={`${product.name} ${idx + 1}`}
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Product Details */}
          <div>
            <div className="flex items-center gap-2 mb-4">
              <Link
                to={business.id === 'nkay-shop' ? '/' : `/store/${business.id}`}
                className="text-sm font-medium text-primary hover:underline"
              >
                {business.name}
              </Link>
              <span className="text-text-light">•</span>
              <span className={`text-xs px-2 py-1 rounded-full ${
                product.status === 'active'
                  ? 'bg-green-100 text-green-700'
                  : 'bg-gray-100 text-gray-500'
              }`}>
                {product.status === 'active' ? 'In Stock' : 'Out of Stock'}
              </span>
            </div>

            <h1 className="text-3xl font-bold text-text mb-4">{product.name}</h1>

            <div className="flex items-center gap-4 mb-4">
              <div className="flex items-center gap-1">
                <Star className="w-5 h-5 fill-yellow-400 text-yellow-400" />
                <span className="font-medium">{product.rating}</span>
                <span className="text-text-light text-sm">({product.reviewCount} reviews)</span>
              </div>
              <span className="text-text-light">•</span>
              <span className="text-sm text-text-light">{product.salesCount} sold</span>
            </div>

            <div className="flex items-center gap-3 mb-6">
              <span className="text-3xl font-bold text-primary">GH₵{price.toLocaleString()}</span>
              {compareAtPrice && compareAtPrice > price && (
                <>
                  <span className="text-xl text-text-light line-through">GH₵{compareAtPrice.toLocaleString()}</span>
                  <span className="text-sm bg-green-100 text-green-700 px-3 py-1 rounded-full font-semibold">
                    Save {discount}%
                  </span>
                </>
              )}
            </div>

            <p className="text-text-light mb-6 leading-relaxed">{product.description}</p>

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
                          {selection[variation.name]}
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
                              onClick={() =>
                                setPickedOptions((current) => ({
                                  ...current,
                                  [variation.name]: label,
                                }))
                              }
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
              </div>
            )}

            {/* Quantity Selector */}
            <div className="flex items-center gap-4 mb-6">
              <span className="text-sm font-medium text-text">Quantity:</span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleQuantityChange(-1)}
                  disabled={quantity <= 1}
                  className="w-10 h-10 rounded-lg border border-gray-200 flex items-center justify-center text-text-light hover:text-primary hover:border-primary transition disabled:opacity-40"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-12 text-center font-medium text-lg">{quantity}</span>
                <button
                  onClick={() => handleQuantityChange(1)}
                  disabled={quantity >= availableQty}
                  className="w-10 h-10 rounded-lg border border-gray-200 flex items-center justify-center text-text-light hover:text-primary hover:border-primary transition disabled:opacity-40"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
              <span className="text-sm text-text-light">{availableQty} available</span>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row gap-3 mb-6">
              <button
                onClick={handleBuyNow}
                disabled={product.stock === 0}
                className="flex-1 flex items-center justify-center gap-2 bg-primary text-white py-3.5 rounded-2xl text-base font-semibold hover:bg-primary/90 transition disabled:opacity-60 disabled:cursor-not-allowed"
              >
                Buy Now
              </button>
              <button
                onClick={handleAddToCart}
                disabled={product.stock === 0}
                className={`flex-1 py-3.5 rounded-2xl text-base font-semibold transition flex items-center justify-center gap-2 border ${
                  product.stock === 0
                    ? 'border-gray-200 text-gray-400 cursor-not-allowed'
                    : 'border-primary text-primary hover:bg-primary hover:text-white'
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
              className={`flex items-center gap-2 text-sm font-medium transition ${
                isInWishlist(product.id)
                  ? 'text-red-500'
                  : 'text-text-light hover:text-primary'
              }`}
            >
              <Heart className={`w-4 h-4 ${isInWishlist(product.id) ? 'fill-red-500' : ''}`} />
              Add to Wishlist
            </button>

            {/* Delivery Info */}
            <div className="mt-6 bg-accent-beige rounded-2xl p-4">
              <div className="flex items-center gap-3 mb-2">
                <Truck className="w-5 h-5 text-primary" />
                <span className="font-medium text-text">Delivery</span>
              </div>
              <p className="text-sm text-text-light">
                {business.deliveryOptions.includes('nkay_delivery')
                  ? 'NKAY Delivery available • 24-48 hours'
                  : 'Business delivery available'}
              </p>
            </div>

            {/* Specifications */}
            <div className="mt-6">
              <h3 className="text-lg font-bold text-text mb-4">Specifications</h3>
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-white rounded-xl p-3 border border-gray-100">
                  <p className="text-xs text-text-light">Category</p>
                  <p className="font-medium text-text text-sm">{product.category}</p>
                </div>
                <div className="bg-white rounded-xl p-3 border border-gray-100">
                  <p className="text-xs text-text-light">SKU</p>
                  <p className="font-medium text-text text-sm">{product.sku || 'N/A'}</p>
                </div>
                <div className="bg-white rounded-xl p-3 border border-gray-100">
                  <p className="text-xs text-text-light">Weight</p>
                  <p className="font-medium text-text text-sm">{product.weight ? `${product.weight} kg` : 'N/A'}</p>
                </div>
                <div className="bg-white rounded-xl p-3 border border-gray-100">
                  <p className="text-xs text-text-light">Stock</p>
                  <p className="font-medium text-text text-sm">{product.stock} units</p>
                </div>
              </div>
            </div>

            {/* Business Info */}
            <div className="mt-6 pt-6 border-t border-gray-100">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-accent-beige to-accent-tan overflow-hidden flex items-center justify-center">
                  {business.logo ? (
                    <img src={business.logo} alt={business.name} className="w-full h-full object-cover" />
                  ) : (
                    <Store className="w-6 h-6 text-primary/50" />
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="font-semibold text-text">{business.name}</h4>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-green-100 text-green-700 rounded-full text-xs">
                      <Check className="w-3 h-3" />
                      Verified
                    </span>
                  </div>
                  <div className="flex items-center gap-4 text-sm text-text-light mt-1">
                    <span className="flex items-center gap-1">
                      <Star className="w-4 h-4 fill-yellow-400 text-yellow-400" />
                      {business.rating} ({business.reviewCount})
                    </span>
                    <span className="flex items-center gap-1">
                      <MapPin className="w-4 h-4" />
                      {business.city}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
