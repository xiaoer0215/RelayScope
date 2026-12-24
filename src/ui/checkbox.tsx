import {Checkbox as CheckboxPrimitive} from "@base-ui/react/checkbox"
import type {ComponentProps} from "react"
import {Check} from "lucide-react"
import {cn} from "./utils"

function Checkbox({className,...props}:ComponentProps<typeof CheckboxPrimitive.Root>){
  return <CheckboxPrimitive.Root data-slot="checkbox" className={cn(
    "peer flex size-4 shrink-0 items-center justify-center rounded-[.25rem] border border-input bg-background text-primary-foreground outline-none transition-colors data-checked:border-primary data-checked:bg-primary focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
    className
  )} {...props}>
    <CheckboxPrimitive.Indicator data-slot="checkbox-indicator"><Check className="size-3" strokeWidth={3}/></CheckboxPrimitive.Indicator>
  </CheckboxPrimitive.Root>
}

export {Checkbox}
