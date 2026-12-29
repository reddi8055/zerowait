export default function PreparationTimeInput({
  id = 'preparationTimeMinutes',
  value,
  onChange,
  labelClassName = 'block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1',
  inputClassName = 'w-full px-3.5 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white',
}) {
  return (
    <div>
      <label htmlFor={id} className={labelClassName}>
        Preparation time (minutes) *
      </label>
      <div className="relative flex items-center">
        <input
          id={id}
          required
          type="number"
          min="1"
          max="180"
          step="1"
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder="15"
          className={`${inputClassName} pr-16`}
        />
        <span className="absolute right-3.5 text-xs font-semibold text-gray-400 pointer-events-none">
          minutes
        </span>
      </div>
      <p className="text-[11px] text-gray-500 mt-1">
        Used internally to estimate when an order will be ready.
      </p>
    </div>
  );
}

