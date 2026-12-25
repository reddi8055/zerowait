// Stepper — shows "Step N of 3" with labeled nodes and a connecting bar.
// Matches the orange/navy ZeroWait theme.
const STEPS = ['Guests', 'Menu', 'Payment'];

export default function Stepper({ currentStep }) {
  // currentStep is 1-indexed (1, 2, or 3)
  return (
    <div className="w-full px-4 py-6">
      <div className="relative flex items-center justify-between max-w-xs mx-auto sm:max-w-sm">
        {/* Connecting line */}
        <div className="absolute top-4 left-0 right-0 h-0.5 bg-gray-200 z-0" />
        <div
          className="absolute top-4 left-0 h-0.5 bg-primary z-0 transition-all duration-500"
          style={{ width: currentStep === 1 ? '0%' : currentStep === 2 ? '50%' : '100%' }}
        />

        {STEPS.map((label, idx) => {
          const stepNum  = idx + 1;
          const done     = currentStep > stepNum;
          const active   = currentStep === stepNum;
          return (
            <div key={label} className="relative z-10 flex flex-col items-center gap-1.5">
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center font-black text-sm border-2 transition-all duration-300
                  ${done   ? 'bg-primary border-primary text-white'       : ''}
                  ${active ? 'bg-primary border-primary text-white scale-110 shadow-md shadow-orange-200' : ''}
                  ${!done && !active ? 'bg-white border-gray-300 text-gray-400' : ''}`}
              >
                {done ? '✓' : stepNum}
              </div>
              <span className={`text-[11px] font-bold uppercase tracking-wide whitespace-nowrap
                ${active ? 'text-primary' : done ? 'text-primary/70' : 'text-gray-400'}`}>
                {label}
              </span>
            </div>
          );
        })}
      </div>
      <p className="text-center text-xs text-gray-400 mt-3 font-semibold">
        Step {currentStep} of {STEPS.length}
      </p>
    </div>
  );
}
