// next/font/google only exists inside the Next.js build. Tests that render a page using it get this instead.
export const Lato = () => ({ className: "font-lato", variable: "font-lato-variable", style: { fontFamily: "Lato" } });
export const Inter = Lato;
