export type SupportTicket={
  id:string,title:string,body:string,createdAt:number,member?:string,
  reply:string|null,repliedAt:number|null,unread?:number,revision:number,updatedAt:number,latestBody:string
}
export type TicketPage={rows:SupportTicket[],page:number,pages:number,total:number}
export type TicketEntry={seq:number,createdAt:number,body:string,staff:number}
export type TicketThread=SupportTicket&{entries:TicketEntry[]}
export type TicketStatus="pending"|"answered"|"all"
