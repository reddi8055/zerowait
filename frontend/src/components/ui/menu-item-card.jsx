import * as React from "react";
import { motion } from "framer-motion";
import { cn, cleanImageUrl } from "@/lib/utils"; // Your utility for classname merging
import { Clock } from "lucide-react";

const MenuItemCard = React.forwardRef(
  (
    {
      className,
      imageUrl,
      fallbackUrl = "/placeholders/food-main.svg",
      description = "",
      isVegetarian,
      name,
      price,
      originalPrice,
      quantity,
      prepTimeInMinutes,
      showPrepTime = false,
      onAdd,
      disabled = false,
      unavailableReason = '',
      availabilityBadge = '',
      ...props
    },
    ref
  ) => {
    const savings = originalPrice - price;
    const resolvedSrc = cleanImageUrl(imageUrl) || fallbackUrl;

    // --- ANIMATION VARIANTS ---
    const cardVariants = {
      initial: { opacity: 0, y: 20 },
      animate: { opacity: 1, y: 0, transition: { duration: 0.4 } },
      hover: { scale: 1.03, transition: { duration: 0.2 } },
    };
    
    const buttonVariants = {
      tap: { scale: 0.95 },
    };

    const vegIconVariants = {
       initial: { scale: 0 },
       animate: { scale: 1, transition: { delay: 0.3, type: "spring", stiffness: 200 } },
    };

    return (
      <motion.div
        ref={ref}
        className={cn(
          "relative flex flex-col w-full max-w-sm overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm group",
          className
        )}
        variants={cardVariants}
        initial="initial"
        animate="animate"
        whileHover="hover"
        layout
        {...props}
      >
        {/* --- IMAGE & ADD BUTTON CONTAINER --- */}
        <div className="relative overflow-hidden rounded-t-xl bg-gray-100">
          <img
            src={resolvedSrc}
            alt={name}
            onError={(e) => {
              if (e.currentTarget.src !== window.location.origin + fallbackUrl) {
                e.currentTarget.src = fallbackUrl;
              }
            }}
            className={`object-cover w-full h-48 transition-transform duration-300 ease-in-out ${disabled ? 'grayscale opacity-60' : 'group-hover:scale-105'}`}
            referrerPolicy="no-referrer"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />

          {availabilityBadge && (
            <span
              className={`absolute top-3 left-3 z-20 px-2.5 py-1 rounded-full text-[11px] font-bold shadow ${
                disabled
                  ? 'bg-red-600 text-white'
                  : 'bg-white/95 text-slate-800 border border-slate-200'
              }`}
            >
              {availabilityBadge}
            </span>
          )}

          {/* --- VEGETARIAN ICON --- */}
          <motion.div 
            className="absolute top-3 right-3"
            variants={vegIconVariants}
            aria-label={isVegetarian ? "Vegetarian" : "Non-Vegetarian"}
          >
            <div className={cn(
              "w-5 h-5 border flex items-center justify-center rounded-md",
              isVegetarian ? "border-green-600 bg-background" : "border-red-600 bg-background"
            )}>
              <div className={cn(
                "w-3 h-3 rounded-full",
                isVegetarian ? "bg-green-600" : "bg-red-600"
              )} />
            </div>
          </motion.div>

          {/* --- ADD BUTTON (FIXED) --- */}
          {!disabled && (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-full flex justify-center">
              <motion.button
                onClick={onAdd}
                variants={buttonVariants}
                whileTap="tap"
                className="px-8 py-2 text-sm font-bold uppercase transition-all duration-300 transform translate-y-4 border rounded-lg shadow-lg opacity-0 bg-background/80 text-foreground backdrop-blur-sm border-border/50 group-hover:opacity-100 group-hover:translate-y-0 hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                aria-label={`Add ${name} to cart`}
              >
                Add
              </motion.button>
            </div>
          )}
        </div>

        {/* --- CONTENT SECTION (FIXED PADDING) --- */}
        <div className="flex flex-col flex-grow p-4 text-left">
          {/* --- PRICING --- */}
          <div className="flex items-baseline gap-2">
            <span className="text-lg font-bold text-foreground">₹{price}</span>
            <span className="text-sm line-through text-muted-foreground">₹{originalPrice}</span>
            {savings > 0 && (
              <span className="text-sm font-semibold text-green-500">SAVE ₹{savings}</span>
            )}
          </div>
          
          {/* --- QUANTITY --- */}
          <p className="mt-1 text-sm text-muted-foreground">{quantity}</p>
          
          {/* --- ITEM NAME & DESCRIPTION --- */}
          <h3 className="mt-2 text-base font-semibold leading-tight text-foreground">{name}</h3>
          {description && (
            <p className="mt-1 text-xs text-muted-foreground line-clamp-2">{description}</p>
          )}
          
          {/* --- PREP TIME (internal restaurant portal only) / UNAVAILABLE REASON --- */}
          {(showPrepTime || (disabled && unavailableReason)) && (
            <div className="flex items-center justify-between gap-2 mt-auto pt-2 text-xs text-muted-foreground">
              {showPrepTime ? (
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="w-3 h-3" />
                  <span>{prepTimeInMinutes} mins</span>
                </span>
              ) : <span />}
              {disabled && unavailableReason && (
                <span className="text-[11px] font-bold text-red-600">{unavailableReason}</span>
              )}
            </div>
          )}
        </div>
      </motion.div>
    );
  }
);

MenuItemCard.displayName = "MenuItemCard";

export { MenuItemCard };
