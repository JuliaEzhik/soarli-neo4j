import type React from "react";

declare global {
  namespace JSX {
    interface IntrinsicElements {
      "exode-mascot": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        mascot?: string;
        src?: string;
        colors?: string;
        mood?: string | number;
        personality?: string;
        follow?: string;
        moments?: string;
        click?: string;
      };
    }
  }
}

export {};
