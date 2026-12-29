export const channelOf = (c: string | null | undefined) => {
  const v = (c || "").toLowerCase();
  return v.includes("airbnb")
    ? "airbnb"
    : v.includes("booking")
      ? "booking"
      : v.includes("decolar")
        ? "decolar"
        : v.includes("diret")
          ? "direta"
          : "outro";
};
