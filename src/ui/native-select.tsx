import * as React from "react"
import { Popover } from "@base-ui/react/popover"
import { CheckIcon, ChevronDownIcon } from "lucide-react"
import { cn } from "./utils"

type NativeSelectProps = Omit<React.ComponentProps<"select">, "size"> & {
  size?: "sm" | "default"
  pickerStyle?: "family"
  renderOption?: (option: HTMLOptionElement) => React.ReactNode
  renderValue?: (value: string) => React.ReactNode
}

type Picker = {
  select: HTMLSelectElement
  options: HTMLOptionElement[]
  active: HTMLOptionElement | undefined
}

// Check the rendered control as well as browser support. Embedded webviews can
// expose the CSS syntax while still drawing the operating system's menu.
function needsPicker(select: HTMLSelectElement, renderOption?: NativeSelectProps["renderOption"], renderValue?: NativeSelectProps["renderValue"]) {
  return !select.multiple && !select.matches(":disabled") &&
    (!!renderOption || !!renderValue || getComputedStyle(select).appearance !== "base-select")
}

function openPicker(select: HTMLSelectElement): Picker {
  const options = Array.from(select.options).filter(option => !option.closest("[hidden]"))
  const enabled = options.filter(option => option.matches(":enabled"))
  select.focus({ preventScroll: true })
  return { select, options, active: enabled.find(option => option.selected) ?? enabled[0] }
}

// The positioner can flip above the field or shrink after the first layout.
// Scroll only the list, not the page or an enclosing dialog.
function revealOption(node: HTMLDivElement | null) {
  const list = node?.parentElement
  if (!node || !list) return
  const observer = new ResizeObserver(() => {
    const item = node.getBoundingClientRect()
    const box = list.getBoundingClientRect()
    if (item.top < box.top + 6) list.scrollTop += item.top - box.top - 6
    else if (item.bottom > box.bottom - 6) list.scrollTop += item.bottom - box.bottom + 6
  })
  observer.observe(list)
  return () => observer.disconnect()
}

// The select remains the focus target and the sole form field. Read its live
// options so fragments, optgroups and component-generated choices all work.
function useSelectPicker(props: Omit<NativeSelectProps, "renderOption" | "renderValue" | "size" | "pickerStyle">, renderOption?: NativeSelectProps["renderOption"], renderValue?: NativeSelectProps["renderValue"], pickerStyle?: NativeSelectProps["pickerStyle"]) {
  const id = React.useId()
  const [picker, setPicker] = React.useState<Picker | null>(null)
  const search = React.useRef({ text: "", time: 0 })
  const select = picker?.select
  const activeId = picker?.active && id + "-" + picker.active.index
  React.useEffect(() => {
    if (!select) return
    search.current.text = ""
    const close = () => setPicker(null)
    const observer = new MutationObserver(close)
    observer.observe(select, { subtree: true, childList: true, characterData: true,
      attributeFilter: ["hidden", "disabled", "label", "value"] })
    const fieldset = select.closest("fieldset")
    if (fieldset) observer.observe(fieldset, { attributeFilter: ["disabled"] })
    const form = select.form
    form?.addEventListener("reset", close)
    return () => {
      observer.disconnect()
      form?.removeEventListener("reset", close)
    }
  }, [select])

  function choose(option?: HTMLOptionElement) {
    setPicker(null)
    if (!select || !option || option.selected || option.matches(":disabled") ||
        select.matches(":disabled") || select.options[option.index] !== option) return
    select.selectedIndex = option.index
    select.dispatchEvent(new Event("input", { bubbles: true }))
    select.dispatchEvent(new Event("change", { bubbles: true }))
  }

  function keyDown(event: React.KeyboardEvent<HTMLSelectElement>) {
    props.onKeyDown?.(event)
    if (event.defaultPrevented || !needsPicker(event.currentTarget, renderOption, renderValue)) return
    const { key, altKey } = event
    const toggle = key === "F4" || (altKey && (key === "ArrowDown" || key === "ArrowUp"))
    if (!picker) {
      if (toggle || key === " " || key === "Enter") {
        event.preventDefault()
        setPicker(openPicker(event.currentTarget))
      }
      return
    }
    if (key === "Tab") return setPicker(null)
    if (event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    if (key === "Escape" || toggle) return setPicker(null)
    if (key === "Enter" || key === " ") return choose(picker.active)
    const items = picker.options.filter(option => option.matches(":enabled"))
    if (!items.length) return
    const index = items.findIndex(option => option === picker.active)
    const steps: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8, Home: -items.length, End: items.length }
    let next = index
    if (Object.hasOwn(steps, key)) {
      next = Math.max(0, Math.min(items.length - 1, index + steps[key]))
    } else if (key.length === 1) {
      const previous = event.timeStamp - search.current.time < 600 ? search.current.text : ""
      const letter = key.toLocaleLowerCase()
      const text = previous === letter ? letter : previous + letter
      search.current = { text, time: event.timeStamp }
      const start = text.length > 1 ? index : index + 1
      const match = [...items.slice(start), ...items.slice(0, start)]
        .find(option => option.label.toLocaleLowerCase().startsWith(text))
      if (match) next = items.indexOf(match)
    }
    if (next !== index) setPicker({ ...picker, active: items[next] })
  }

  const handlers: React.ComponentProps<"select"> = {
    "aria-expanded": picker ? true : props["aria-expanded"],
    "aria-controls": picker ? id : props["aria-controls"],
    "aria-activedescendant": activeId ?? props["aria-activedescendant"],
    onKeyDown: keyDown,
    onMouseDown(event) {
      props.onMouseDown?.(event)
      if (event.button === 0 && needsPicker(event.currentTarget, renderOption, renderValue)) event.preventDefault()
    },
    onClick(event) {
      props.onClick?.(event)
      if (event.defaultPrevented || !needsPicker(event.currentTarget, renderOption, renderValue)) return
      event.preventDefault()
      setPicker(picker ? null : openPicker(event.currentTarget))
    },
  }

  const menu = picker && <Popover.Root open onOpenChange={(open, details) => {
    // The select's own click toggles it. Dismissing on pointerdown would reopen it.
    if (!open && details.event.target !== picker.select) setPicker(null)
  }}>
    <Popover.Portal>
      <Popover.Positioner anchor={picker.select} align="start" sideOffset={4} collisionPadding={10}
        positionMethod="fixed" className="z-[250]">
        <Popover.Popup id={id} role="listbox" className={"select-picker"+(pickerStyle==="family"?" select-picker-family":"")} dir={getComputedStyle(picker.select).direction}
          initialFocus={false} finalFocus={false} onMouseDown={event => event.preventDefault()}
          aria-label={props["aria-label"]} aria-labelledby={props["aria-labelledby"]}>
          {picker.options.map((option, index) => {
            const group = option.closest("optgroup")
            const disabled = option.matches(":disabled")
            return <React.Fragment key={option.index}>
              {group && group !== picker.options[index - 1]?.parentElement &&
                <div className="select-group-label">{group.label}</div>}
              <div id={id + "-" + option.index} role="option" aria-selected={option.selected}
                aria-disabled={disabled} data-active={option === picker.active}
                ref={option === picker.active ? revealOption : undefined}
                onClick={event => { event.preventDefault(); if (!disabled) choose(option) }}>
                {renderOption?.(option)??option.label}{option.selected && <CheckIcon size={15} aria-hidden="true" />}
              </div>
            </React.Fragment>
          })}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
  return { handlers, menu }
}

function NativeSelect({
  className,
  size = "default",
  pickerStyle,
  renderOption,
  renderValue,
  ...props
}: NativeSelectProps) {
  const { handlers, menu } = useSelectPicker(props, renderOption, renderValue, pickerStyle)
  const selectedValue = typeof props.value === "string" ? props.value : typeof props.defaultValue === "string" ? props.defaultValue : ""
  return (
    <div
      className={cn(
        "group/native-select relative w-fit has-[select:disabled]:opacity-50",
        className
      )}
      data-slot="native-select-wrapper"
      data-size={size}
      dir={props.dir}
    >
      <select
        data-slot="native-select"
        data-custom-value={renderValue?"true":undefined}
        data-size={size}
        className="h-8 w-full min-w-0 appearance-none rounded-md border border-input bg-transparent py-1 pe-8 ps-2.5 text-sm transition-colors outline-none select-none placeholder:text-muted-foreground focus-visible:border-ring disabled:pointer-events-none disabled:cursor-not-allowed aria-invalid:border-destructive data-[size=sm]:h-7 data-[size=sm]:rounded-[min(var(--radius-md),10px)] data-[size=sm]:py-0.5 dark:bg-input/30 dark:hover:bg-input/50 dark:aria-invalid:border-destructive/50"
        {...props}
        {...handlers}
      />
      {renderValue&&<span data-slot="native-select-value" aria-hidden="true">{renderValue(selectedValue)}</span>}
      <ChevronDownIcon
        className="pointer-events-none absolute top-1/2 end-2.5 size-4 -translate-y-1/2 text-muted-foreground select-none"
        aria-hidden="true"
        data-slot="native-select-icon"
      />
      {menu}
    </div>
  )
}

function NativeSelectOption({
  className,
  ...props
}: React.ComponentProps<"option">) {
  return (
    <option
      data-slot="native-select-option"
      className={cn("bg-[Canvas] text-[CanvasText]", className)}
      {...props}
    />
  )
}

function NativeSelectOptGroup({
  className,
  ...props
}: React.ComponentProps<"optgroup">) {
  return (
    <optgroup
      data-slot="native-select-optgroup"
      className={cn("bg-[Canvas] text-[CanvasText]", className)}
      {...props}
    />
  )
}

export { NativeSelect, NativeSelectOptGroup, NativeSelectOption }
