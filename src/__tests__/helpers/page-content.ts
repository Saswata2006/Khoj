import type { ReactElement } from "react";

/** Resolve the async child of an App Router page's Suspense boundary in SSR tests. */
export function pageContent<Props>(page: (props: Props) => ReactElement) {
  return (props: Props): Promise<ReactElement> => {
    const { children } = page(props).props as {
      children: { type: (props: Props) => Promise<ReactElement>; props: Props };
    };
    return children.type(children.props);
  };
}
