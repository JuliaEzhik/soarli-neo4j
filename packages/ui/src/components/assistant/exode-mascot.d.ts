import type React from "react";

type ExodeMascotProps = React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
  mascot?: string;
  src?: string;
  colors?: string;
  mood?: string | number;
  personality?: string;
  follow?: string;
  moments?: string;
  click?: string;
};

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "exode-mascot": ExodeMascotProps;
    }
  }
}

export {};
